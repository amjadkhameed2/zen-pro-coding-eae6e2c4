# Migration roadmap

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
- [ ] Apply `db-upgrades/0004_rcm_hybrid_upgrade.sql`, set `PHI_VAULT_KEY`, upload real rule packs.
- [ ] Apply the five requested SQL migration files in the exact user-specified order; blocked by an existing `app_role` type in file 1.
- [ ] Review the uploaded ZenPro upgrade notes and ZIP, implement requested AI-coding improvements, and commit changes for repository sync.
- [ ] Add insurance selection before document uploads, with Medicare state selection and commercial payer choices.
- [ ] Add secure case deletion with confirmation and verify related records are removed safely.
- [ ] Commit completed changes so the connected GitHub sync can carry them to the repository.
