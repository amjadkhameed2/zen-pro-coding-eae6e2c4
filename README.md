# ZenPro Coding — AI Medical Billing & Coding

Built with TanStack Start, React 19, TypeScript, Tailwind v4 and Lovable Cloud (Supabase).

## Run

```sh
npm i
npm run dev      # http://localhost:8080 (or the port Vite prints)
npm test         # 167 tests
npm run build
```

Your `.env` (Lovable Cloud connection) is unchanged. The database (`supabase/`, `drizzle/`) is managed by Lovable and was not modified.

## What's in the app

| Area | Route | Notes |
| --- | --- | --- |
| Login + plans | `/auth` | Sign in / create account, searchable paid-plan details, **Email to buy** |
| Dashboard | `/dashboard` | KPIs, 14-day activity chart, status donut, recent records, payer mix, admin tables |
| Upload | `/cases` | OCR + AI coding; each record shows its folder path |
| Patient folders | `/patients` | **Year / Month / Date / Patient name** tree, search, per-folder ZIP download |
| Admin | `/admin` | Approvals, practices, API keys, upgrade packs |

### Patient folders
Folders are derived from each record's patient name and date of service (upload date if no DOS), e.g.
`2026/12 - December/2026-12-19/Jane Doe`. "Download ZIP" saves the original files in that structure.

### Paid plans / buying
Edit `src/lib/plans.ts` to change plan names, features and **prices** (`price: null` shows "Request a quote").
All "Email to buy" buttons open an email to `samdevid02062023@gmail.com` (`BUY_EMAIL` in the same file).

### Privacy
The login page only searches **plan details**. Patient search requires sign-in (header search, dashboard, `/patients`).

## More docs
- `docs/UPGRADE.md` — RCM hybrid upgrade setup, required secrets, honest limits, and the Lovable migration roadmap.
- `upgrade-packs/README.md` — building admin upgrade packs.
