# RCM Hybrid upgrade - setup

1. **Database**: run `supabase/migrations/20261208000004_rcm_hybrid_upgrade.sql` (idempotent). It adds the PHI vault, learning memory, claim outcomes, payer policy cache, SNOMED cache, upgrade packs, rule packs, Excludes1 table, prompt overrides and the private `upgrade-packs` storage bucket (admin-only).
2. **Secrets** (env or Lovable secrets):
   - `PHI_VAULT_KEY` - **required** for re-identification across requests (>= 16 random chars; AES-256-GCM). Without it the vault is not stored; de-identification still happens before every AI call.
   - `XAI_API_KEY` (xAI Grok, optional), `AI_PROVIDER` = `gemini` (default) or `xai`, `XAI_MODEL` (default `grok-4`). Grok can also be added in Admin → API keys. If the preferred provider has no usable key, the other is used automatically.
   - Optional env fallbacks: `UMLS_API_KEY`, `OPENFDA_API_KEY` (or add them in Admin → API keys).
3. **Admin → Integrations**: add Gemini/Jina keys as before, optional UMLS (free, NLM UTS account) and openFDA keys, press **Test all** for NPPES / CMS Coverage / openFDA / UMLS.
4. **Load rule data**: Admin → **Upgrade packs**. Upload `upgrade-packs/sample-pack.zip` to try it, then build real packs (see `upgrade-packs/README.md`): CMS ICD-10-CM Tabular XML (Excludes1), NCCI MUE/PTP CSVs, CMS add-on code edits.

## What changed (guide item → implementation)
| Guide item | Where |
|---|---|
| 18-class Safe Harbor tokenization + per-patient date shift | `src/lib/rcm/deidentify.ts`, applied in `pipeline.server.ts` before extraction, coding, validation, recode, chat and ERA AI calls; results restored locally |
| Encrypted token vault | `phi-vault.server.ts` |
| Negation / experiencer / temporality + outpatient-vs-inpatient uncertain-dx rule | `src/lib/clinical-context.ts` |
| CARC/RARC classification, only coding denials = negative example, CO-45/PR never learned | `carc-rarc.ts`, `era.functions.ts` |
| Composite memory key + effective_year/valid_until expiry | `memory-key.ts`, `memory.server.ts`, SQL |
| Paid-history poisoning guard ("paid" only by admin/auditor) | `era.functions.ts` `recordManualOutcome` |
| AMA MDM E/M calculator (+ time, prolonged services) | `em-mdm.ts`, `rcm-checks.ts` |
| ICD-10 Excludes1 | `icd10-excludes.ts` (+CMS XML parser) |
| Add-on code dependency | `addon-codes.ts` |
| Version-aware payer policy cache table | SQL `payer_policy_cache` + `free-apis.server.ts` (`mcdFinalLcds`, `mcdCoveredIcd10`) |
| Field-aware OCR thresholds, 2-pass agreement, checkbox + table handling, coder review | `ocr-confidence.ts`, `clientOcr.ts`, `OcrReviewList.tsx` |
| Evidence line numbers, RVU estimate, clean-claim score breakdown, physician queries | `clean-claim-score.ts`, `physician-query.ts`, `RcmSummaryPanel.tsx` |
| Admin zip upload | `upgrade-packs.server.ts`, `upgrade.functions.ts`, Admin UI |
| Free APIs | `free-apis.server.ts`: NPPES, CMS Coverage (MCD), UMLS/SNOMED crosswalk, openFDA NDC (+ existing NLM ICD-10/HCPCS/RxNorm) |

## Honest limits (read before production)
- **Date shifting is not strict HIPAA Safe Harbor** (Safe Harbor requires removing date elements except year). It is a deliberate trade-off for global-period math; document it in your compliance file.
- **De-identification runs on the server before the AI call**, not in the browser: the raw record reaches your own Supabase/server, never the AI provider. A browser-only (zero-knowledge) design would need the OCR + de-id port moved to the client; `deidentify.ts` is pure TypeScript and can be reused there.
- Narrative NER is rule/cue-based (employer, facility, location phrases, names). It accepts `extraScrubbers` so an ONNX NER model can be plugged in; none is bundled.
- **Free Gemini tier has no BAA / zero-data-retention guarantee.** Use a paid/enterprise tier with a BAA before real PHI. The residual-identifier gate blocks obvious leaks but cannot prove absence of PHI.
- Second OCR pass is a binarised Tesseract run (agreement check), not a different engine; there is no pixel-level checkbox detector (text/glyph checkboxes are normalised).
- CMS Coverage / UMLS endpoint shapes were written from the public docs and could not be exercised live from the build sandbox: use **Admin → Test all**.
- RVU dollars use the Medicare fee-schedule RVUs in your Turso table x a default CF (33.4009); payer contract rates differ.
- Upgrade packs hot-apply **data** only. Code upgrades (full-project zip) are archived and need a redeploy.
- The built-in Excludes1 seed is small; load the CMS Tabular XML pack for the full list.

---

## Claim-review upgrade (deterministic layer after the AI)

The AI output varies between runs, so these checks re-verify the finished report from the record text and fixed rules. They produce findings and physician queries; they never invent a service or diagnosis. The only automatic change is lowering an E/M level that is higher than the documentation supports.

| Area | What is checked |
|---|---|
| E/M | MDM vs time; time spent on separately billed procedures is subtracted ("42 min including 8 min for cryotherapy" = 34 min); an upcoded level is corrected downwards |
| Diagnosis pointers | 1-based, 1-4 per line, none out of range, no 0-based indexes, primary diagnosis first |
| Missed charges | ECG, POC A1c/glucose/strep/flu/pregnancy, urinalysis, injections, vaccines, spirometry, screening instruments, tobacco counselling, advance care planning, venipuncture; services that were only ordered/scheduled/referred are ignored |
| CLIA | QW required on common waived tests (83036, 82947, 85018, 87880, 87804, 86308) |
| G2211 | Needs an office E/M; with modifier 25 only when the other service is preventive/vaccine; Medicare suggestion when a chronic condition is managed |
| ECG | 93000 vs 93010 against place of service |
| Global periods | E/M billed with a 000/010/090-day procedure needs 25/57/24 (reads the CMS table in Turso) |
| ICD-10 | I10 vs I11/I12/I13 combinations, E11.9 with complications, BMI without obesity diagnosis, uncertain wording in outpatient notes, obesity class codes, hyperglycemia/hypoglycemia, integral symptoms |
| Documentation | hypoglycemia documented but not coded, incomplete/contradictory plan lines, medication list vs plan changes |
| Verdict | READY_TO_BILL only when no blocking finding remains; the AI's own verdict is kept as `ai_verdict`; stale statements about codes no longer on the claim (for example a replaced 17004) are removed from the validation block |

### Limits (read before relying on it)
- QW list, global-period handling and G2211 policy are encoded from public CMS rules and must be re-checked every year. Extend lists through an Upgrade Pack when CMS changes them.
- Global-surgery modifiers 24/79 across different dates need the patient's surgical history, which a single note does not contain.
- Estimated dollars need the full Physician Fee Schedule file. Re-export `PPRRVU2026` with the columns `NON-FAC PE RVU`, `FACILITY PE RVU`, `MP RVU`, `NON-FACILITY TOTAL`, `FACILITY TOTAL` (plus the ones you already load) and run `load-cms-to-turso.mjs --only=pfs`. The estimate is national (no locality GPCI).
- The deterministic layer reads the note text with patterns. It reduces misses, it does not replace a certified coder's review.

## Auto-correction layer (v2)

Root cause found on the fake record: the client-side "token saver" (`medicalFilter.ts`) dropped the section
"TESTS PERFORMED IN OFFICE TODAY", so neither the AI nor the rule checks ever saw the ECG and the POC A1c.
Fixes:

| Area | Change |
|---|---|
| `medicalFilter.ts` | New keep-section "In-office services"; unknown ALL-CAPS section titles are kept; service lines (ECG, POC, CLIA, cryotherapy, injection...) survive inside dropped sections. |
| `coding.functions.ts` | The deterministic layer now reads the FULL transcription (nothing from it goes to an AI), not the filtered text. |
| `claim-corrections.ts` (new) | (1) Lesion-count codes: 1 = 17000, 2-14 = 17000 + 17003 x(n-1), 15+ = 17004; ambiguous counts are never guessed. (2) Procedure/test lines re-linked to a diagnosis that supports them (AK -> L57.0, ECG -> cardiac dx, A1c/glucose -> diabetes dx); an error when no supporting dx exists. (3) Auto-add only when the note says performed AND resulted/interpreted: 93000 (written interpretation), 83036-QW (CLIA-waived). |
| `claim-review.ts` | `finalizeReport` writes the deterministic reasons into `scrubbing.checks`, so "All passed" never sits next to open items; validation overall becomes FIX_REQUIRED when the verdict is FIX_FIRST. |
| `pipeline.server.ts` | Medical-necessity score counts only lines with a RELEVANT diagnosis (not any pointer). |
| `RcmSummaryPanel.tsx` | Every auto-correction is listed ("Verify against the chart"). |

Limits: relevance map covers AK destruction, ECG, A1c/glucose only; other procedures still need an LCD/Article
coverage table (planned). Auto-add is limited to two services on purpose; everything else stays a query.
Lesion-count correction handles actinic keratosis destruction only (not warts 17110/17111 or skin tags).

## v3 fixes (found on the second live run)

- `compliance.server.ts`: PFS status **X is no longer an error** (lab codes such as 83036 are paid under the CLFS). I = warning (use the Medicare replacement code), N = warning (non-covered, ABN/GY), X = info.
  The false error had made the AI validation loop "remove" 83036 and add modifier 59 to 93000.
- `compliance.server.ts`: new warning when 59/XE/XS/XP/XU is on a line that no active NCCI edit on the claim requires.
- `coding.functions.ts`: deterministic corrections now run BEFORE the verification block and the AI validation loop (on the de-identified text), and again after restore on the full text (idempotent).
- `CodingReportPanel.tsx`: diagnosis pointers are rendered 1-based (CMS-1500 style). Old reports that contain a 0 are still shown 0-based. Before this fix the table displayed every pointer one diagnosis off (17000 looked linked to N40.0).

## v4: Medicare coverage check (LCD Billing & Coding Articles)

1. Load the data once (and again after each CMS update), from the extracted Articles / LCDs / NCDs folders:
   `node load-cms-coverage-to-turso.mjs "C:\cms-coverage"` (needs `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`).
   It creates / replaces only the `cms_*` tables, keeps approved policies only (status A, no display_id), keeps ICD-10
   covered and non-covered lists apart, and prints a diagnostics block at the end.
2. Admin -> Integrations: set "Default state for Medicare coverage check" (e.g. NJ). The record's facility state
   (`encounter.facility_state`, newly extracted) takes priority when it is present.
3. For Medicare cases the engine looks up the Articles that list each billed CPT/HCPCS for the provider state's MAC on
   the date of service and compares the diagnoses pointed to that line with the covered / non-covered ICD-10 lists.

Behaviour:
- Warning / query only, except ONE auto-fix: if a covered diagnosis is already documented and coded on the claim, that
  line is re-pointed to it (listed under "Auto-corrected"). A diagnosis is never added.
- Articles with several code groups: the CPT-group to ICD-group pairing is assumed from the group numbers. Those
  findings say so and are never auto-fixed.
- Only the latest version of each Article is loaded. A date of service before that version's effective date finds no
  Article (older versions are not available in the "current" download).
- LCD narrative requirements (frequency, age, failed conservative therapy, documentation) are not evaluated.
- Other fixes in v4: `claim-corrections.ts` kind `coverage_repoint`; compliance findings carry area `coverage`.

## v5 – ORTH-001A review (bilateral + validation cleanup)
- Modifier-50 lines must point at BOTH laterality diagnoses (auto-fixed when both are already on the claim; never adds a dx).
- Orphan diagnosis check (dx not linked to any line: info, warning if primary).
- AI "verify POS" FAIL downgraded when POS is a valid CMS code and the record states it; stale FIX_REQUIRED no longer shown beside READY_TO_BILL.
- Irrelevant "lacks E/M documentation" gap dropped for procedure-only claims (also from the score).
- Test: src/test/bilateral.test.ts

## v6 – SURG-001A review (modifier 57, provider-stated MDM)
- E/M with an explicit "decision for surgery" + same/next-day timing gets modifier 57 (no timing -> warning only).
- If the provider documents the MDM level (e.g. "Medical decision making: high complexity") and the element count is lower, the level is NOT auto-downcoded and the AI validation loop no longer sees an error; a warning asks a human to verify.
- primary_diagnosis_index out of range (1-based answer) is reset to 0.
- Test: src/test/surgDecision.test.ts

## v7 – De-id gate fix
- Gate no longer flags its own tokens (e.g. "Member ID: HEALTHPLAN_ID_01") or placeholders (None/Unknown/N/A). Real unredacted IDs still block.

---

# Migration roadmap (from Lovable)

- [x] Safely inspect the archive and record migration status.
- [x] Connect Lovable Cloud, enable the source sign-in methods, create private file storage, and apply the app schema/access rules.
- [x] Port ZenPro Coding pages, workflows, assets, and compatible provider integrations.
- [x] Check route metadata, runtime logs, focused app tests, sitemap, and preview screens.
- [ ] Import existing records, user identities, and stored file bytes (waiting for sanitized exports after preview).
- [ ] Activate the first admin login (pending-page hookup is complete; waiting for the signed-in account to execute the one-time setup and verify admin access).
- [ ] Verify a signed-in create/read/update/delete workflow and user privacy (waiting for an account export and first administrator mapping).
- [ ] Restore Gemini/Jina/Turso credentials and reference data (waiting for the first administrator and provider values).
- [x] Confirm Lovable Database is enabled as requested.
- [ ] Review the uploaded medical coding blueprint and upgrade the existing app without recreating it.
- [x] Hybrid RCM upgrade: de-identification + vault, context tagging, CARC/RARC learning loop, composite memory, MDM calculator, Excludes1, add-on checks, OCR confidence review, clean-claim score, admin upgrade-pack upload, free CMS/NLM/FDA API integrations (see UPGRADE.md).
- [ ] Apply `supabase/migrations/20261208000004_rcm_hybrid_upgrade.sql`, set `PHI_VAULT_KEY`, upload real rule packs.
- [ ] Apply the five requested SQL migration files in the exact user-specified order; blocked by an existing `app_role` type in file 1.
- [ ] Review the uploaded ZenPro upgrade notes and ZIP, implement requested AI-coding improvements, and commit changes for repository sync.
- [ ] Add insurance selection before document uploads, with Medicare state selection and commercial payer choices.
- [ ] Add secure case deletion with confirmation and verify related records are removed safely.
- [ ] Commit completed changes so the connected GitHub sync can carry them to the repository.
