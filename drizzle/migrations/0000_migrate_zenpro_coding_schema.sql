CREATE TYPE public.app_role AS ENUM ('admin', 'auditor', 'coder');
CREATE TYPE public.case_status AS ENUM ('draft', 'processing', 'coded', 'reviewed', 'exported');
CREATE TYPE public.msg_role AS ENUM ('user', 'assistant', 'system');
CREATE TYPE public.approval_status AS ENUM ('pending', 'approved', 'rejected');

CREATE OR REPLACE FUNCTION public.tg_set_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text,
  display_name text,
  practice text,
  approval_status public.approval_status NOT NULL DEFAULT 'pending',
  approved_by uuid REFERENCES auth.users(id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE INDEX profiles_practice_idx ON public.profiles (practice);

CREATE TABLE public.user_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role public.app_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, role)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_roles TO authenticated;
GRANT ALL ON public.user_roles TO service_role;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
CREATE INDEX user_roles_user_id_idx ON public.user_roles (user_id);

CREATE TABLE public.practices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text UNIQUE NOT NULL,
  share_within_practice boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.practices TO authenticated;
GRANT ALL ON public.practices TO service_role;
ALTER TABLE public.practices ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  title text NOT NULL,
  patient_ref text,
  date_of_service date,
  specialty text,
  payer text,
  document_number text,
  practice text,
  status public.case_status NOT NULL DEFAULT 'draft',
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cases TO authenticated;
GRANT ALL ON public.cases TO service_role;
ALTER TABLE public.cases ENABLE ROW LEVEL SECURITY;
CREATE INDEX cases_user_updated_idx ON public.cases (user_id, updated_at DESC);
CREATE INDEX cases_practice_idx ON public.cases (practice);

CREATE TABLE public.case_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  storage_path text NOT NULL,
  size_bytes bigint,
  doc_type text,
  ocr_text text,
  filtered_text text,
  ocr_status text NOT NULL DEFAULT 'pending',
  ocr_error text,
  ocr_source text,
  page_count integer,
  ocr_pages integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.case_documents TO authenticated;
GRANT ALL ON public.case_documents TO service_role;
ALTER TABLE public.case_documents ENABLE ROW LEVEL SECURITY;
CREATE INDEX case_documents_case_idx ON public.case_documents (case_id);
CREATE INDEX case_documents_user_created_idx ON public.case_documents (user_id, created_at DESC);

CREATE TABLE public.extracted_data (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  data jsonb NOT NULL,
  model text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.extracted_data TO authenticated;
GRANT ALL ON public.extracted_data TO service_role;
ALTER TABLE public.extracted_data ENABLE ROW LEVEL SECURITY;
CREATE INDEX extracted_data_case_version_idx ON public.extracted_data (case_id, version DESC);
CREATE INDEX extracted_data_user_created_idx ON public.extracted_data (user_id, created_at DESC);

CREATE TABLE public.coding_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  report jsonb NOT NULL,
  model text,
  overall_confidence text,
  gaps jsonb,
  validation jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.coding_reports TO authenticated;
GRANT ALL ON public.coding_reports TO service_role;
ALTER TABLE public.coding_reports ENABLE ROW LEVEL SECURITY;
CREATE INDEX coding_reports_case_version_idx ON public.coding_reports (case_id, version DESC);
CREATE INDEX coding_reports_user_created_idx ON public.coding_reports (user_id, created_at DESC);

CREATE TABLE public.chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  role public.msg_role NOT NULL,
  content text NOT NULL,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_messages TO authenticated;
GRANT ALL ON public.chat_messages TO service_role;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;
CREATE INDEX chat_messages_case_created_idx ON public.chat_messages (case_id, created_at ASC);
CREATE INDEX chat_messages_user_created_idx ON public.chat_messages (user_id, created_at DESC);

CREATE TABLE public.era_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  era_text text NOT NULL,
  denial_reason text,
  suggestions jsonb NOT NULL,
  model text,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.era_reviews TO authenticated;
GRANT ALL ON public.era_reviews TO service_role;
ALTER TABLE public.era_reviews ENABLE ROW LEVEL SECURITY;
CREATE INDEX era_reviews_case_created_idx ON public.era_reviews (case_id, created_at DESC);
CREATE INDEX era_reviews_user_created_idx ON public.era_reviews (user_id, created_at DESC);

CREATE TABLE public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  action text NOT NULL,
  entity_type text,
  entity_id uuid,
  metadata jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.audit_logs TO authenticated;
GRANT ALL ON public.audit_logs TO service_role;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
CREATE INDEX audit_logs_user_created_idx ON public.audit_logs (user_id, created_at DESC);

CREATE TABLE public.api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN ('gemini', 'jina')),
  label text NOT NULL,
  api_key text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  priority integer NOT NULL DEFAULT 0,
  usage_count bigint NOT NULL DEFAULT 0,
  fail_count integer NOT NULL DEFAULT 0,
  last_error text,
  last_used_at timestamptz,
  cooldown_until timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.api_keys TO authenticated;
GRANT ALL ON public.api_keys TO service_role;
ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;
CREATE INDEX api_keys_provider_active_idx ON public.api_keys (provider, is_active, priority);

CREATE TABLE public.system_config (
  key text PRIMARY KEY,
  value text,
  is_secret boolean NOT NULL DEFAULT false,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_config TO authenticated;
GRANT ALL ON public.system_config TO service_role;
ALTER TABLE public.system_config ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.search_cache (
  query_hash text PRIMARY KEY,
  query text NOT NULL,
  results jsonb NOT NULL,
  hit_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '30 days')
);
GRANT SELECT ON public.search_cache TO authenticated;
GRANT ALL ON public.search_cache TO service_role;
ALTER TABLE public.search_cache ENABLE ROW LEVEL SECURITY;
CREATE INDEX search_cache_expires_idx ON public.search_cache (expires_at);

CREATE TABLE public.compliance_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id uuid NOT NULL REFERENCES public.cases(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  report_version integer,
  turso_available boolean NOT NULL DEFAULT false,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_checks TO authenticated;
GRANT ALL ON public.compliance_checks TO service_role;
ALTER TABLE public.compliance_checks ENABLE ROW LEVEL SECURITY;
CREATE INDEX compliance_checks_case_created_idx ON public.compliance_checks (case_id, created_at DESC);
CREATE INDEX compliance_checks_user_created_idx ON public.compliance_checks (user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  );
$$;

CREATE OR REPLACE FUNCTION public.is_approved(_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = _user_id AND approval_status = 'approved'
  );
$$;

CREATE OR REPLACE FUNCTION public.can_read_shared_case(_case_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.cases c
    JOIN public.profiles viewer
      ON viewer.id = (SELECT auth.uid())
      AND viewer.approval_status = 'approved'
      AND viewer.practice IS NOT NULL
    JOIN public.practices p
      ON p.name = c.practice AND p.share_within_practice
    WHERE c.id = _case_id AND c.practice = viewer.practice
  );
$$;

CREATE OR REPLACE FUNCTION public.same_practice_sharing(_owner text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles owner_profile
    JOIN public.profiles viewer
      ON viewer.id = (SELECT auth.uid())
      AND viewer.approval_status = 'approved'
      AND viewer.practice IS NOT NULL
    JOIN public.practices p
      ON p.name = owner_profile.practice AND p.share_within_practice
    WHERE owner_profile.id::text = _owner
      AND owner_profile.practice = viewer.practice
  );
$$;

CREATE OR REPLACE FUNCTION public.prevent_self_approval()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.approval_status IS DISTINCT FROM OLD.approval_status
     OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
     OR NEW.approved_at IS DISTINCT FROM OLD.approved_at THEN
    IF NOT public.has_role((SELECT auth.uid()), 'admin'::public.app_role) THEN
      RAISE EXCEPTION 'Only admins can change approval status';
    END IF;
    NEW.approved_by := (SELECT auth.uid());
    NEW.approved_at := now();
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.profiles_guard_practice()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.practice IS DISTINCT FROM OLD.practice THEN
    IF NOT public.has_role((SELECT auth.uid()), 'admin'::public.app_role) THEN
      RAISE EXCEPTION 'Only admins can change practice';
    END IF;
    IF NEW.practice IS NOT NULL THEN
      INSERT INTO public.practices (name) VALUES (NEW.practice)
      ON CONFLICT (name) DO NOTHING;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  new_practice text := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data->>'practice', '')), '');
BEGIN
  INSERT INTO public.profiles (id, email, display_name, practice, approval_status)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'display_name', NEW.raw_user_meta_data->>'full_name', split_part(COALESCE(NEW.email, ''), '@', 1)),
    new_practice,
    'pending'
  ) ON CONFLICT (id) DO NOTHING;

  IF new_practice IS NOT NULL THEN
    INSERT INTO public.practices (name) VALUES (new_practice)
    ON CONFLICT (name) DO NOTHING;
  END IF;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'coder')
  ON CONFLICT (user_id, role) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER profiles_updated BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();
CREATE TRIGGER profiles_guard_approval BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.prevent_self_approval();
CREATE TRIGGER profiles_guard_practice BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_guard_practice();
CREATE TRIGGER cases_updated BEFORE UPDATE ON public.cases
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();
CREATE TRIGGER case_documents_updated BEFORE UPDATE ON public.case_documents
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();
CREATE TRIGGER api_keys_updated BEFORE UPDATE ON public.api_keys
  FOR EACH ROW EXECUTE FUNCTION public.tg_set_updated_at();
CREATE TRIGGER zenpro_auth_user_created AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE POLICY "profiles_read_own_or_admin" ON public.profiles
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid()) OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));
CREATE POLICY "profiles_admin_update" ON public.profiles
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

CREATE POLICY "user_roles_read_own_or_admin" ON public.user_roles
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "user_roles_admin_insert" ON public.user_roles
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "user_roles_admin_update" ON public.user_roles
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "user_roles_admin_delete" ON public.user_roles
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

CREATE POLICY "practices_admin_read" ON public.practices
  FOR SELECT TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "practices_admin_insert" ON public.practices
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "practices_admin_update" ON public.practices
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

CREATE POLICY "cases_read_allowed" ON public.cases
  FOR SELECT TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
    OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
    OR (SELECT public.can_read_shared_case(id))
  );
CREATE POLICY "cases_insert_own_approved" ON public.cases
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "cases_update_own_approved" ON public.cases
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "cases_delete_own_approved" ON public.cases
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));

CREATE POLICY "case_documents_read_allowed" ON public.case_documents
  FOR SELECT TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
    OR (SELECT public.can_read_shared_case(case_id))
  );
CREATE POLICY "case_documents_insert_own_approved" ON public.case_documents
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "case_documents_update_own_approved" ON public.case_documents
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "case_documents_delete_own_approved" ON public.case_documents
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));

CREATE POLICY "extracted_data_read_allowed" ON public.extracted_data
  FOR SELECT TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
    OR (SELECT public.can_read_shared_case(case_id))
  );
CREATE POLICY "extracted_data_insert_own_approved" ON public.extracted_data
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "extracted_data_update_own_approved" ON public.extracted_data
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "extracted_data_delete_own_approved" ON public.extracted_data
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));

CREATE POLICY "coding_reports_read_allowed" ON public.coding_reports
  FOR SELECT TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
    OR (SELECT public.can_read_shared_case(case_id))
  );
CREATE POLICY "coding_reports_insert_own_approved" ON public.coding_reports
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "coding_reports_update_own_approved" ON public.coding_reports
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "coding_reports_delete_own_approved" ON public.coding_reports
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));

CREATE POLICY "chat_messages_read_allowed" ON public.chat_messages
  FOR SELECT TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
    OR (SELECT public.can_read_shared_case(case_id))
  );
CREATE POLICY "chat_messages_insert_own_approved" ON public.chat_messages
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "chat_messages_update_own_approved" ON public.chat_messages
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "chat_messages_delete_own_approved" ON public.chat_messages
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));

CREATE POLICY "era_reviews_read_allowed" ON public.era_reviews
  FOR SELECT TO authenticated
  USING (
    (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
    OR (SELECT public.can_read_shared_case(case_id))
  );
CREATE POLICY "era_reviews_insert_own_approved" ON public.era_reviews
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "era_reviews_update_own_approved" ON public.era_reviews
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "era_reviews_delete_own_approved" ON public.era_reviews
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));

CREATE POLICY "audit_logs_read_own_or_admin" ON public.audit_logs
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "audit_logs_insert_own" ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()));

CREATE POLICY "api_keys_admin_all" ON public.api_keys
  FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "system_config_admin_all" ON public.system_config
  FOR ALL TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "search_cache_read_approved_or_admin" ON public.search_cache
  FOR SELECT TO authenticated
  USING (
    (SELECT public.is_approved((SELECT auth.uid())))
    OR (SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role))
  );
CREATE POLICY "search_cache_admin_insert" ON public.search_cache
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "search_cache_admin_update" ON public.search_cache
  FOR UPDATE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)))
  WITH CHECK ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));
CREATE POLICY "search_cache_admin_delete" ON public.search_cache
  FOR DELETE TO authenticated
  USING ((SELECT public.has_role((SELECT auth.uid()), 'admin'::public.app_role)));

CREATE POLICY "compliance_checks_read_allowed" ON public.compliance_checks
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "compliance_checks_insert_own_approved" ON public.compliance_checks
  FOR INSERT TO authenticated
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "compliance_checks_update_own_approved" ON public.compliance_checks
  FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))))
  WITH CHECK (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));
CREATE POLICY "compliance_checks_delete_own_approved" ON public.compliance_checks
  FOR DELETE TO authenticated
  USING (user_id = (SELECT auth.uid()) AND (SELECT public.is_approved((SELECT auth.uid()))));

CREATE POLICY "case_documents_storage_read_own" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'case-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
CREATE POLICY "case_documents_storage_insert_own_approved" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'case-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND (SELECT public.is_approved((SELECT auth.uid())))
  );
CREATE POLICY "case_documents_storage_update_own" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'case-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
CREATE POLICY "case_documents_storage_delete_own" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'case-documents'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );
CREATE POLICY "case_documents_storage_practice_read" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'case-documents'
    AND (SELECT public.same_practice_sharing((storage.foldername(name))[1]))
  );

REVOKE EXECUTE ON FUNCTION public.tg_set_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.prevent_self_approval() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.profiles_guard_practice() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_approved(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.can_read_shared_case(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.same_practice_sharing(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_approved(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_read_shared_case(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.same_practice_sharing(text) TO authenticated, service_role;