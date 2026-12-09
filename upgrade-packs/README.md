# Upgrade packs

Admin → Integrations → **Upgrade packs (upload .zip)**. A pack is a zip with `manifest.json` at its root.

| entry `type` | file | effect |
|---|---|---|
| `rules` (`kind`: `addon_codes`, `carc`, `rarc`) | JSON | replaces the active table of that kind (rollback restores the previous one) |
| `icd10cm_tabular_xml` | CMS ICD-10-CM Tabular XML (free, cms.gov) | loads every `<excludes1>` note (chapter/section/code level, inherited by children) |
| `ncci_mue_csv` | `code,max_units,mai,rationale` | upserts into Turso `ncci_mue_limits` |
| `ncci_ptp_csv` | `column_1,column_2,modifier,rationale` | upserts into Turso `ncci_ptp_edits` |
| `prompt` (`key`: extraction / orchestrator / validation) | text, >= 200 chars | overrides that AI prompt (rollback = back to built-in) |

Safety: only data is applied - nothing in the zip is executed, API keys are never read from packs, paths with `..`/absolute paths are rejected, size and entry limits apply.
Turso CSV imports are upserts and are **not** undone by Rollback.
A zip that contains `package.json` + `src/` and no manifest is treated as a **full project upgrade**: it is archived in history and must be redeployed (Git push / publish) because running server code cannot be replaced from inside the app.

`sample-pack/` is a working example (`sample-pack.zip` is the same folder zipped).
