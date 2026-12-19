import { createFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/privacy")({
  head: () => ({
    meta: [
      { title: "Privacy Policy — ZenPro Coding" },
      {
        name: "description",
        content: "How ZenPro Coding handles protected health information and user data.",
      },
      { property: "og:title", content: "Privacy Policy — ZenPro Coding" },
      {
        property: "og:description",
        content: "How ZenPro Coding handles protected health information and user data.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Privacy,
});

function Privacy() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <Link to="/">
        <Button variant="ghost" size="sm" className="mb-6">
          ← Back
        </Button>
      </Link>
      <h1 className="text-3xl font-semibold tracking-tight">Privacy Policy</h1>
      <p className="mt-2 text-sm text-muted-foreground">Last updated: October 2026</p>
      <div className="mt-8 space-y-6 text-sm leading-relaxed text-muted-foreground">
        <section>
          <h2 className="text-base font-semibold text-foreground">
            Your records are private to you
          </h2>
          <p className="mt-1">
            Every case, document, report and chat you create belongs to your account alone. Access
            is enforced at the database level: no other user can search, view, edit or export your
            records, even by typing a record's address directly. Administrators can see account
            status for user management but treat record content as confidential.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">HIPAA-aligned design</h2>
          <p className="mt-1">
            ZenPro Coding is designed with HIPAA-aligned safeguards: data is encrypted in transit
            and at rest, access is logged (who viewed, created, edited, exported or deleted a record
            and when), sessions expire after inactivity, and patient identifiers are never placed in
            URLs.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">What we store</h2>
          <p className="mt-1">
            The medical documents you upload, the structured clinical data and coding reports
            derived from them, your account details (email, display name), and an access log of key
            actions. We do not sell or share your data, and we do not use your records to advertise.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">AI processing</h2>
          <p className="mt-1">
            Document transcription, clinical extraction and coding are performed by AI models on the
            content you upload. Outputs are validated and stored alongside the source document so
            every code can be traced back to the chart.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">Deletion</h2>
          <p className="mt-1">
            You can delete any case and its documents at any time from the dashboard. Deleting your
            account removes your profile and role records; contact us to request full data erasure.
          </p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-foreground">Contact</h2>
          <p className="mt-1">
            Privacy questions: info@zenprocoding.com · (609) 371-5953 · 753 Twin Rivers Dr N,
            Hightstown, NJ 08520.
          </p>
        </section>
      </div>
    </main>
  );
}
