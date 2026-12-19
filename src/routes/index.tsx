import { createFileRoute, Link } from "@tanstack/react-router";
import {
  Stethoscope,
  Sparkles,
  ShieldCheck,
  Lock,
  FileSearch,
  Activity,
  ClipboardCheck,
  Brain,
  Building2,
  Stethoscope as StethIcon,
  HeartPulse,
  UploadCloud,
  ScanText,
  FileCheck2,
  Menu,
  CheckCircle2,
  Phone,
  Mail,
  MapPin,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useState } from "react";
import { BUY_EMAIL, buildBuyMailto } from "@/lib/plans";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ZenPro Coding — AI Medical Coding Engine" },
      {
        name: "description",
        content:
          "ZenPro Coding reads medical charts and produces evidence-backed ICD-10, CPT and HCPCS codes with built-in claim scrubbing, compliance checks and a final billable report.",
      },
      { property: "og:title", content: "ZenPro Coding — AI Medical Coding Engine" },
      {
        property: "og:description",
        content:
          "Upload charts. Get complete, evidence-backed, scrubbed medical coding — built to reduce coding errors and claim denials.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "ZenPro Coding — AI Medical Coding Engine" },
      {
        name: "twitter:description",
        content:
          "Upload charts. Get complete, evidence-backed, scrubbed medical coding — built to reduce coding errors and claim denials.",
      },
    ],
  }),
  component: Landing,
});

const NAV = [
  { label: "Features", href: "#features" },
  { label: "How It Works", href: "#how-it-works" },
  { label: "Compliance", href: "#compliance" },
  { label: "FAQ", href: "#faq" },
];

const FEATURES = [
  {
    icon: Brain,
    title: "Automatic Code Assignment",
    body: "The agent reads the full chart and assigns ICD-10-CM, CPT, HCPCS Level II, modifiers and units — every documented service gets its own line with DX pointers.",
  },
  {
    icon: ClipboardCheck,
    title: "Claim Scrubbing",
    body: "Every report runs through claim-level checks before you see it — bundling, unit limits, coverage rules and required fields — so problems surface before submission.",
  },
  {
    icon: ShieldCheck,
    title: "Compliance & Audit Protection",
    body: "Each code carries an evidence quote from the record and a source reference, giving you a defensible trail for auditors and payers.",
  },
  {
    icon: StethIcon,
    title: "Specialty-Specific Coding",
    body: "Cardiology, orthopedics, dermatology, GI, oncology infusion and more — the right rule set is loaded for each specialty and chart type.",
  },
  {
    icon: FileCheck2,
    title: "Accuracy Check Before Submission",
    body: "A second-pass self-review re-scans the chart against a mandatory service inventory and validates every diagnosis pointer before the report is final.",
  },
  {
    icon: Activity,
    title: "Reports & Dashboard",
    body: "Printable claim-ready reports, Excel/CSV and JSON exports, version history for every recode, and a dashboard of all your coding work.",
  },
];

const COMPARISON = {
  manual: [
    "Hours spent reading charts line by line",
    "Missed billable services reduce revenue",
    "Inconsistent code choices between coders",
    "Denials discovered only after submission",
    "Hard to reconstruct why a code was picked",
  ],
  ai: [
    "Full chart read in seconds, every time",
    "Mandatory service inventory hunts for every billable line",
    "One consistent, documented methodology",
    "Claim scrubbed and validated before you bill",
    "Every code cites the exact chart evidence",
  ],
};

const STEPS = [
  {
    icon: UploadCloud,
    title: "Upload chart",
    body: "Drop in PDFs, scans, DOCX or text. Batch upload supported — OCR runs automatically on every page.",
  },
  {
    icon: ScanText,
    title: "AI reads and codes",
    body: "Clinical extraction builds a structured patient and encounter record, then the coding agent assigns final ICD-10, CPT/HCPCS, modifiers and units.",
  },
  {
    icon: FileSearch,
    title: "Scrub and validate",
    body: "Claim-level checks: bundling, unit limits, coverage, medical necessity, modifiers and required fields — each check passes or is flagged with a fix.",
  },
  {
    icon: FileCheck2,
    title: "Final report",
    body: "A claim-ready report with a clear recommendation, confidence score, denial risk and documentation gaps — exportable to PDF, Excel or JSON.",
  },
];

const FAQS = [
  {
    q: "Is the coding final, or does a human still have to review it?",
    a: "The agent is a self-sufficient full coder: every response is a complete, final recommendation with codes, rationale, scrubbing results and a confidence score. If documentation is genuinely insufficient, it says exactly what is missing rather than guessing.",
  },
  {
    q: "How does ZenPro Coding keep patient data private?",
    a: "Every record is private to the account that created it, enforced at the database level — not just in the interface. Access is logged, sessions time out after inactivity, and sensitive data is never placed in URLs.",
  },
  {
    q: "What happens when the documentation is incomplete?",
    a: "Missing fields print as \u201CNot found in documentation\u201D — the agent never invents values. When two conflicting values appear in a chart, it flags the conflict with both values so you can resolve it.",
  },
  {
    q: "Which specialties and chart types are supported?",
    a: "Office visits, ED, inpatient, surgical/operative notes, consultations, telehealth, lab and radiology — across specialties including cardiology, orthopedics, dermatology, GI, oncology infusion, and more.",
  },
  {
    q: "Can it help with denials after submission?",
    a: "Yes. Paste a denial or EOB and the Denial Assist agent explains the root cause with CARC/RARC codes, proposes exact corrections, and drafts an appeal letter.",
  },
];

function Landing() {
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Sticky nav */}
      <header className="sticky top-0 z-40 border-b bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3">
          <a href="#" className="flex items-center gap-2.5">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-primary to-primary/70 text-primary-foreground shadow-md shadow-primary/25">
              <Stethoscope className="h-4 w-4" />
            </div>
            <div className="leading-tight">
              <span className="block font-semibold tracking-tight">ZenPro Coding</span>
              <span className="block text-[9px] uppercase tracking-[0.2em] text-muted-foreground">
                AI Medical Coder
              </span>
            </div>
          </a>
          <nav
            className="hidden items-center gap-6 text-sm font-medium text-muted-foreground md:flex"
            aria-label="Main"
          >
            {NAV.map((n) => (
              <a key={n.href} href={n.href} className="transition-colors hover:text-foreground">
                {n.label}
              </a>
            ))}
          </nav>
          <div className="hidden items-center gap-2 md:flex">
            <Link to="/auth">
              <Button variant="ghost" size="sm">
                Login
              </Button>
            </Link>
            <a href={buildBuyMailto(null)}>
              <Button size="sm" className="gap-2">
                <Sparkles className="h-4 w-4" />
                Request a Demo
              </Button>
            </a>
          </div>
          <button
            className="md:hidden"
            aria-label="Toggle menu"
            onClick={() => setMenuOpen((v) => !v)}
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
        {menuOpen && (
          <div className="border-t px-6 py-3 md:hidden">
            <nav className="flex flex-col gap-3 text-sm" aria-label="Mobile">
              {NAV.map((n) => (
                <a key={n.href} href={n.href} onClick={() => setMenuOpen(false)}>
                  {n.label}
                </a>
              ))}
              <div className="flex gap-2 pt-1">
                <Link to="/auth" className="flex-1">
                  <Button variant="outline" className="w-full">
                    Login
                  </Button>
                </Link>
                <a href={buildBuyMailto(null)} className="flex-1">
                  <Button className="w-full">Request a Demo</Button>
                </a>
              </div>
            </nav>
          </div>
        )}
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0" aria-hidden>
          <div className="absolute -top-24 -left-24 h-96 w-96 rounded-full bg-primary/15 blur-3xl" />
          <div className="absolute -right-32 top-10 h-[26rem] w-[26rem] rounded-full bg-accent/40 blur-3xl" />
        </div>
        <div className="relative mx-auto max-w-6xl px-6 py-16 lg:py-24">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-medium text-primary">
              <Sparkles className="h-3.5 w-3.5" />
              Evidence-backed coding
            </span>
            <h1 className="mt-4 text-4xl font-semibold tracking-tight sm:text-5xl">
              AI medical coding for CPT, ICD-10 and HCPCS —{" "}
              <span className="bg-gradient-to-r from-primary to-primary/60 bg-clip-text text-transparent">
                complete and final
              </span>
            </h1>
            <p className="mt-4 max-w-lg text-base text-muted-foreground">
              Upload a chart and ZenPro Coding returns a claim-ready set of codes with evidence,
              claim scrubbing, compliance checks, a confidence score and a clear go/no-go
              recommendation. Built to reduce coding errors and claim denials.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a href={buildBuyMailto(null)}>
                <Button size="lg" className="gap-2">
                  <Sparkles className="h-4 w-4" />
                  Request a Demo
                </Button>
              </a>
              <Link to="/auth">
                <Button size="lg" variant="outline">
                  Login
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Trust strip */}

      <section className="border-y bg-muted/40">
        <div className="mx-auto grid max-w-6xl grid-cols-2 gap-4 px-6 py-6 text-sm md:grid-cols-4">
          {[
            { icon: ShieldCheck, label: "HIPAA-aligned design" },
            { icon: Lock, label: "Encrypted in transit & at rest" },
            { icon: FileSearch, label: "Full audit logging" },
            { icon: Building2, label: "Private, per-user records" },
          ].map((t) => (
            <div key={t.label} className="flex items-center gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-accent text-primary">
                <t.icon className="h-4 w-4" />
              </span>
              <span className="font-medium text-muted-foreground">{t.label}</span>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section id="features" className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-center text-3xl font-semibold tracking-tight">
          Everything a coder does — done by the agent
        </h2>
        <p className="mx-auto mt-2 max-w-2xl text-center text-sm text-muted-foreground">
          One autonomous agent covers the full coding workflow end to end.
        </p>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div
              key={f.title}
              className="group rounded-2xl border bg-card p-6 shadow-sm transition hover:-translate-y-0.5 hover:shadow-lg hover:shadow-primary/10"
            >
              <span className="grid h-11 w-11 place-items-center rounded-xl bg-primary/10 text-primary transition group-hover:bg-primary group-hover:text-primary-foreground">
                <f.icon className="h-5 w-5" />
              </span>
              <h3 className="mt-4 font-semibold">{f.title}</h3>
              <p className="mt-2 text-sm text-muted-foreground">{f.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Comparison */}
      <section className="border-y bg-muted/30">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <h2 className="text-center text-3xl font-semibold tracking-tight">
            Manual coding vs AI coding
          </h2>
          <div className="mt-10 grid gap-5 md:grid-cols-2">
            <div className="rounded-2xl border bg-card p-6">
              <h3 className="flex items-center gap-2 font-semibold">
                <HeartPulse className="h-4 w-4 text-muted-foreground" />
                Manual coding
              </h3>
              <ul className="mt-4 space-y-3 text-sm text-muted-foreground">
                {COMPARISON.manual.map((t) => (
                  <li key={t} className="flex gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-muted-foreground/40" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl border border-primary/30 bg-primary/5 p-6 shadow-sm">
              <h3 className="flex items-center gap-2 font-semibold text-primary">
                <Sparkles className="h-4 w-4" />
                ZenPro Coding
              </h3>
              <ul className="mt-4 space-y-3 text-sm">
                {COMPARISON.ai.map((t) => (
                  <li key={t} className="flex gap-2 text-foreground/90">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="mx-auto max-w-6xl px-6 py-20">
        <h2 className="text-center text-3xl font-semibold tracking-tight">How it works</h2>
        <p className="mx-auto mt-2 max-w-xl text-center text-sm text-muted-foreground">
          From raw chart to claim-ready report in four steps.
        </p>
        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <div key={s.title} className="relative rounded-2xl border bg-card p-6">
              <span className="absolute -top-3 left-6 rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-bold text-primary-foreground">
                Step {i + 1}
              </span>
              <span className="grid h-10 w-10 place-items-center rounded-xl bg-accent text-primary">
                <s.icon className="h-5 w-5" />
              </span>
              <h3 className="mt-3 font-semibold">{s.title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Compliance */}
      <section id="compliance" className="border-y bg-muted/30">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <div className="grid items-center gap-10 lg:grid-cols-2">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3 py-1 text-xs font-medium text-primary">
                <ShieldCheck className="h-3.5 w-3.5" />
                Compliance built in
              </span>
              <h2 className="mt-4 text-3xl font-semibold tracking-tight">
                Checked against the rules that get claims denied
              </h2>
              <p className="mt-3 text-sm text-muted-foreground">
                Before any report is called final, the agent runs claim-level checks against the
                rule categories payers and auditors look at — and shows you the result, check by
                check.
              </p>
              <ul className="mt-5 grid gap-2.5 text-sm sm:grid-cols-2">
                {[
                  "NCCI bundling edits",
                  "MUE unit limits",
                  "LCD / NCD coverage",
                  "Modifier validity",
                  "Medical necessity linking",
                  "Age & gender conflicts",
                  "Place of service match",
                  "Global period rules",
                  "Duplicate services",
                  "Required claim fields",
                  "Signed & dated note",
                  "HCC / chronic condition support",
                ].map((t) => (
                  <li key={t} className="flex items-center gap-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>
            <div className="rounded-2xl border bg-card p-6 shadow-sm">
              <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
                Sample scrubbing output
              </h3>
              <div className="mt-4 space-y-3 text-sm">
                {[
                  ["PASS", "NCCI bundling", "No bundled code pairs on this claim."],
                  ["PASS", "MUE units", "All units within daily limits."],
                  [
                    "WARNING",
                    "Coverage",
                    "Diagnosis lacks full specificity — verify LCD coverage.",
                  ],
                  ["PASS", "Medical necessity", "Every line points to a supporting diagnosis."],
                  [
                    "ERROR",
                    "Required fields",
                    "Rendering provider NPI missing — add before billing.",
                  ],
                ].map(([st, name, detail]) => (
                  <div
                    key={name}
                    className="flex items-start gap-3 rounded-lg border bg-background/60 px-3 py-2"
                  >
                    <span
                      className={`mt-0.5 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${st === "PASS" ? "bg-emerald-100 text-emerald-800" : st === "WARNING" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800"}`}
                    >
                      {st}
                    </span>
                    <div>
                      <p className="font-medium">{name}</p>
                      <p className="text-xs text-muted-foreground">{detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="mx-auto max-w-3xl px-6 py-20">
        <h2 className="text-center text-3xl font-semibold tracking-tight">
          Frequently asked questions
        </h2>
        <Accordion type="single" collapsible className="mt-8">
          {FAQS.map((f, i) => (
            <AccordionItem key={i} value={`q${i}`}>
              <AccordionTrigger className="text-left font-medium">{f.q}</AccordionTrigger>
              <AccordionContent className="text-sm text-muted-foreground">{f.a}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </section>

      {/* CTA banner */}
      <section className="mx-auto max-w-6xl px-6 pb-20">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-r from-primary/90 via-primary to-primary/80 px-8 py-14 text-center text-primary-foreground shadow-2xl">
          <div className="pointer-events-none absolute inset-0" aria-hidden>
            <Stethoscope
              className="absolute -right-16 -top-16 h-72 w-72 opacity-10"
              strokeWidth={0.7}
            />
          </div>
          <h2 className="text-3xl font-semibold tracking-tight">
            See ZenPro Coding on your own charts
          </h2>
          <p className="mx-auto mt-3 max-w-xl text-sm opacity-90">
            Book a short demo — bring a real (de-identified) chart and watch it coded, scrubbed and
            reported live.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <a href={buildBuyMailto(null)}>
              <Button size="lg" variant="secondary" className="gap-2">
                <Sparkles className="h-4 w-4" />
                Request a Demo
              </Button>
            </a>
            <Link to="/auth">
              <Button
                size="lg"
                variant="outline"
                className="border-white/40 bg-transparent text-primary-foreground hover:bg-white/10"
              >
                Login
              </Button>
            </Link>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t bg-muted/40">
        <div className="mx-auto grid max-w-6xl gap-8 px-6 py-12 md:grid-cols-3">
          <div>
            <div className="flex items-center gap-2.5">
              <div className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-primary to-primary/70 text-primary-foreground">
                <Stethoscope className="h-4 w-4" />
              </div>
              <span className="font-semibold tracking-tight">ZenPro Coding</span>
            </div>
            <p className="mt-3 max-w-xs text-sm text-muted-foreground">
              AI medical coding built to reduce coding errors and claim denials, with evidence on
              every code.
            </p>
          </div>
          <div>
            <h3 className="text-sm font-semibold">Contact</h3>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li className="flex items-center gap-2">
                <Phone className="h-3.5 w-3.5" />
                (609) 371-5953
              </li>
              <li className="flex items-center gap-2">
                <Mail className="h-3.5 w-3.5" />
                {BUY_EMAIL}
              </li>
              <li className="flex items-start gap-2">
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                753 Twin Rivers Dr N, Hightstown, NJ 08520
              </li>
            </ul>
          </div>
          <div>
            <h3 className="text-sm font-semibold">Company</h3>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              <li>
                <a href="#features" className="hover:text-foreground">
                  Features
                </a>
              </li>
              <li>
                <a href="#faq" className="hover:text-foreground">
                  FAQ
                </a>
              </li>
              <li>
                <Link to="/privacy" className="hover:text-foreground">
                  Privacy policy
                </Link>
              </li>
              <li>
                <Link to="/terms" className="hover:text-foreground">
                  Terms of service
                </Link>
              </li>
            </ul>
          </div>
        </div>
        <div className="border-t py-4 text-center text-xs text-muted-foreground">
          © {new Date().getFullYear()} ZenPro Coding. All rights reserved.
        </div>
      </footer>
    </div>
  );
}
