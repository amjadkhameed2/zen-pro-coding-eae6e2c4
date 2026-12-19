import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/terms")({
  head: () => ({
    meta: [
      { title: "Terms of Service — ZenPro Coding" },
      {
        name: "description",
        content: "Terms governing use of the ZenPro Coding AI medical coding service.",
      },
      { property: "og:title", content: "Terms of Service — ZenPro Coding" },
      {
        property: "og:description",
        content: "Terms governing use of the ZenPro Coding AI medical coding service.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Terms,
});

function Terms() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <Link to="/">
        <Button variant="ghost" size="sm" className="mb-6">
          ← Back
        </Button>
      </Link>
      <h1 className="text-3xl font-semibold tracking-tight">Terms of Service</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: October 2026</p>
      <div className="mt-8 space-y-6 text-sm leading-relaxed text-muted-foreground">
        <section>
          <h2 className="text-base font-semibold text-foreground">1. The service</h2>
          <p className="mt-1">
            ZenPro Coding is an AI medical coding assistant. It reads medical records you upload and
            produces coding reports with evidence, claim scrubbing results and recommendations. It
            is a decision-support tool for professional coding staff, not a substitute for
            professional judgment.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">2. Your responsibilities</h2>
          <p className="mt-1">
            You are responsible for reviewing output before billing, for using only de-identified or
            lawfully held patient data, and for compliance with HIPAA and payer requirements
            applicable to your organization. You agree not to use the service to upcode, unbundle or
            otherwise submit claims the documentation does not support.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">3. Accounts & access</h2>
          <p className="mt-1">
            Accounts are personal. You may not share credentials or access another user's records.
            We may suspend or revoke access for misuse, non-payment or security threats. Sessions
            expire after a period of inactivity as a security measure.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">4. Data & privacy</h2>
          <p className="mt-1">
            Handling of protected health information is described in our Privacy Policy, which forms
            part of these terms.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">5. Disclaimers</h2>
          <p className="mt-1">
            The service is provided "as is". Coding rules change over time; always verify
            current-year code sets, payer policies and coverage determinations before final
            submission. We do not guarantee claim acceptance or payment outcomes.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">6. Contact</h2>
          <p className="mt-1">
            Questions about these terms: info@zenprocoding.com · (609) 371-5953 · 753 Twin Rivers Dr
            N, Hightstown, NJ 08520.
          </p>
        </section>
      </div>
    </main>
  );
}
