-- ZenPro Coding - Hybrid RCM upgrade (idempotent: safe to run more than once)
-- Apply in the Supabase SQL editor (or ask Lovable to run it as a migration).
-- Adds: de-identified text + PHI token vault, OCR review flags, composite-key
-- learning memory with CARC/RARC outcomes, version-aware payer policy cache,
-- rule packs / Excludes1 rules / prompt overrides, Upgrade Pack registry + storage bucket,
-- extra API-key providers (UMLS, openFDA).

-- ------------------------------------------------------------------ documents
ALTER TABLE public.case_documents ADD COLUMN IF NOT EXISTS deid_text text;
ALTER TABLE public.case_documents ADD COLUMN IF NOT EXISTS deid_stats jsonb;
ALTER TABLE public.case_documents ADD COLUMN IF NOT EXISTS ocr_review jsonb;

-- -------------------------------------------------------- extra API providers
ALTER TABLE public.api_keys DROP CONSTRAINT IF EXISTS api_keys_provider_check;
ALTER TABLE public.api_keys
  ADD CONSTRAINT api_keys_provider_check CHECK (provider IN ('gemini', 'jina', 'umls', 'openfda', 'xai'));

-- ----------------------------------------------------------- PHI token vault
-- Ciphertext only (AES-GCM, key = PHI_VAULT_KEY server secret). Never selected by LLM code paths.
CREATE TABLE IF NOT EXISTS public.phi_token_vault (
  case_id uuid PRIMARY KEY REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  ciphertext text NOT NULL,
  iv text NOT NULL,
  key_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.phi_token_vault TO authenticated;
GRANT ALL ON public.phi_token_vault TO service_role;
ALTER TABLE public.phi_token_vault ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "phi_vault_owner" ON public.phi_token_vault;
CREATE POLICY "phi_vault_owner" ON public.phi_token_vault FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- ------------------------------------------------- learning memory (no PHI)
CREATE TABLE IF NOT EXISTS public.coding_memory (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash text NOT NULL,
  context_hash text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('trusted', 'negative')),
  key_string text NOT NULL,
  payer text,
  plan_type text,
  pos text,
  age_band text,
  gender text,
  snomed_set text[] NOT NULL DEFAULT '{}',
  cpt_set text[] NOT NULL DEFAULT '{}',
  icd_set text[] NOT NULL DEFAULT '{}',
  paid_count integer NOT NULL DEFAULT 0,
  denied_count integer NOT NULL DEFAULT 0,
  last_carc jsonb,
  cpt_year integer NOT NULL,
  icd_fiscal_year integer NOT NULL,
  effective_year integer NOT NULL,
  valid_until date NOT NULL,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  UNIQUE (key_hash, kind)
);
CREATE INDEX IF NOT EXISTS coding_memory_context_idx ON public.coding_memory (context_hash, kind);
GRANT SELECT ON public.coding_memory TO authenticated;
GRANT ALL ON public.coding_memory TO service_role;
ALTER TABLE public.coding_memory ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "coding_memory_read" ON public.coding_memory;
CREATE POLICY "coding_memory_read" ON public.coding_memory FOR SELECT TO authenticated USING (true);

-- Writes go through this SECURITY DEFINER function so counters stay atomic and
-- only the server-validated outcome path can change the learning memory.
CREATE OR REPLACE FUNCTION public.record_coding_outcome(
  _key_hash text, _context_hash text, _kind text, _key_string text, _payer text, _plan_type text,
  _pos text, _age_band text, _gender text, _snomed text[], _cpt text[], _icd text[],
  _carc jsonb, _cpt_year integer, _icd_fy integer, _valid_until date
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not authenticated'; END IF;
  IF _kind NOT IN ('trusted', 'negative') THEN RAISE EXCEPTION 'bad kind'; END IF;
  INSERT INTO public.coding_memory AS m (
    key_hash, context_hash, kind, key_string, payer, plan_type, pos, age_band, gender,
    snomed_set, cpt_set, icd_set, paid_count, denied_count, last_carc,
    cpt_year, icd_fiscal_year, effective_year, valid_until)
  VALUES (
    _key_hash, _context_hash, _kind, _key_string, _payer, _plan_type, _pos, _age_band, _gender,
    _snomed, _cpt, _icd,
    CASE WHEN _kind = 'trusted' THEN 1 ELSE 0 END,
    CASE WHEN _kind = 'negative' THEN 1 ELSE 0 END,
    _carc, _cpt_year, _icd_fy, _cpt_year, _valid_until)
  ON CONFLICT (key_hash, kind) DO UPDATE SET
    paid_count = m.paid_count + CASE WHEN _kind = 'trusted' THEN 1 ELSE 0 END,
    denied_count = m.denied_count + CASE WHEN _kind = 'negative' THEN 1 ELSE 0 END,
    last_carc = COALESCE(EXCLUDED.last_carc, m.last_carc),
    valid_until = GREATEST(m.valid_until, EXCLUDED.valid_until),
    last_seen = now();
END $$;
REVOKE ALL ON FUNCTION public.record_coding_outcome FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_coding_outcome TO authenticated, service_role;

-- Outcomes per case (835 ERA / manual) with the denial reason preserved
CREATE TABLE IF NOT EXISTS public.claim_outcomes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('era', 'manual')),
  outcome text NOT NULL,
  signals jsonb NOT NULL DEFAULT '[]'::jsonb,
  era jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS claim_outcomes_case_idx ON public.claim_outcomes (case_id, created_at DESC);
GRANT SELECT, INSERT ON public.claim_outcomes TO authenticated;
GRANT ALL ON public.claim_outcomes TO service_role;
ALTER TABLE public.claim_outcomes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "claim_outcomes_owner" ON public.claim_outcomes;
CREATE POLICY "claim_outcomes_owner" ON public.claim_outcomes FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK (user_id = (SELECT auth.uid()));

-- ------------------------------------------- version-aware payer policy cache
CREATE TABLE IF NOT EXISTS public.payer_policy_cache (
  cache_key text PRIMARY KEY,            -- payer|codes|YYYY-MM
  payload jsonb NOT NULL,
  version_hash text,                     -- hash of LCD/Article effective + revision dates
  source_dates jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payer_policy_cache TO authenticated;
GRANT ALL ON public.payer_policy_cache TO service_role;
ALTER TABLE public.payer_policy_cache ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "policy_cache_rw" ON public.payer_policy_cache;
CREATE POLICY "policy_cache_rw" ON public.payer_policy_cache FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ------------------------------------------------------------ SNOMED cache
CREATE TABLE IF NOT EXISTS public.snomed_cache (
  term_key text PRIMARY KEY,
  canonical text NOT NULL,
  snomed text,
  source text NOT NULL,
  icd10 jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.snomed_cache TO authenticated;
GRANT ALL ON public.snomed_cache TO service_role;
ALTER TABLE public.snomed_cache ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "snomed_cache_rw" ON public.snomed_cache;
CREATE POLICY "snomed_cache_rw" ON public.snomed_cache FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- ------------------------------------------------- Upgrade packs + rule data
CREATE TABLE IF NOT EXISTS public.upgrade_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  version text NOT NULL,
  filename text NOT NULL,
  sha256 text NOT NULL,
  size_bytes bigint NOT NULL,
  storage_path text NOT NULL,
  status text NOT NULL CHECK (status IN ('applied', 'archived', 'failed', 'rolled_back')),
  kind text NOT NULL DEFAULT 'data' CHECK (kind IN ('data', 'full_project')),
  manifest jsonb,
  summary jsonb,
  error text,
  uploaded_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.upgrade_packs TO authenticated;
GRANT ALL ON public.upgrade_packs TO service_role;
ALTER TABLE public.upgrade_packs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "upgrade_packs_admin" ON public.upgrade_packs;
CREATE POLICY "upgrade_packs_admin" ON public.upgrade_packs FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

CREATE TABLE IF NOT EXISTS public.rule_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pack_id uuid REFERENCES public.upgrade_packs(id) ON DELETE CASCADE,
  kind text NOT NULL,
  data jsonb NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rule_packs_kind_idx ON public.rule_packs (kind, active);
GRANT SELECT ON public.rule_packs TO authenticated;
GRANT ALL ON public.rule_packs TO service_role;
ALTER TABLE public.rule_packs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "rule_packs_read" ON public.rule_packs;
CREATE POLICY "rule_packs_read" ON public.rule_packs FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "rule_packs_admin_write" ON public.rule_packs;
CREATE POLICY "rule_packs_admin_write" ON public.rule_packs FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

CREATE TABLE IF NOT EXISTS public.icd10_excludes1 (
  id bigserial PRIMARY KEY,
  pack_id uuid REFERENCES public.upgrade_packs(id) ON DELETE CASCADE,
  code text NOT NULL,
  excludes text NOT NULL,
  note text,
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS icd10_excludes1_code_idx ON public.icd10_excludes1 (code);
GRANT SELECT ON public.icd10_excludes1 TO authenticated;
GRANT ALL ON public.icd10_excludes1 TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.icd10_excludes1_id_seq TO authenticated, service_role;
ALTER TABLE public.icd10_excludes1 ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "excludes1_read" ON public.icd10_excludes1;
CREATE POLICY "excludes1_read" ON public.icd10_excludes1 FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "excludes1_admin_write" ON public.icd10_excludes1;
CREATE POLICY "excludes1_admin_write" ON public.icd10_excludes1 FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

CREATE TABLE IF NOT EXISTS public.prompt_overrides (
  key text PRIMARY KEY,                  -- extraction | orchestrator | validation
  content text NOT NULL,
  pack_id uuid REFERENCES public.upgrade_packs(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.prompt_overrides TO authenticated;
GRANT ALL ON public.prompt_overrides TO service_role;
ALTER TABLE public.prompt_overrides ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "prompt_overrides_read" ON public.prompt_overrides;
CREATE POLICY "prompt_overrides_read" ON public.prompt_overrides FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS "prompt_overrides_admin_write" ON public.prompt_overrides;
CREATE POLICY "prompt_overrides_admin_write" ON public.prompt_overrides FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

-- --------------------------------------------- private storage bucket (admin)
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('upgrade-packs', 'upgrade-packs', false, 104857600)
ON CONFLICT (id) DO NOTHING;
DROP POLICY IF EXISTS "upgrade_packs_admin_all" ON storage.objects;
CREATE POLICY "upgrade_packs_admin_all" ON storage.objects FOR ALL TO authenticated
  USING (bucket_id = 'upgrade-packs' AND (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK (bucket_id = 'upgrade-packs' AND (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
