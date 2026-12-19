import { useMemo, useState } from "react";
import { Check, Lock, Mail, Search, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BUY_EMAIL, PLANS, buildBuyMailto, planPriceLabel, searchPlans } from "@/lib/plans";
import { cn } from "@/lib/utils";

/**
 * Searchable paid-plan details with a "buy by email" button.
 * Public (login page): it only ever shows plan information. Patient data is never searched here;
 * patient search lives behind sign-in.
 */
export function PlanSearch({ className }: { className?: string }) {
  const [query, setQuery] = useState("");
  const results = useMemo(() => searchPlans(query), [query]);
  const looksLikePatientSearch = /\b(patient|mrn|dob|chart|record)s?\b/i.test(query);

  return (
    <section id="plans" aria-labelledby="plans-title" className={cn("w-full", className)}>
      <div className="mx-auto max-w-3xl text-center">
        <h2 id="plans-title" className="text-2xl font-semibold tracking-tight">
          Paid plans
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Search plan details, then email us to buy. We reply with a quote and set up your
          workspace.
        </p>
        <form role="search" className="relative mt-5" onSubmit={(e) => e.preventDefault()}>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search plans — e.g. ‘medicare’, ‘team’, ‘audit’, ‘unlimited seats’"
            aria-label="Search paid plan details"
            className="h-12 rounded-xl bg-card/90 pl-10 pr-10 text-base shadow-sm"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-muted-foreground hover:bg-muted"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </form>
        {looksLikePatientSearch && (
          <p className="mt-3 inline-flex items-center gap-2 rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs text-primary">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            Patient records are private. Sign in above, then use “Search patients” inside the app.
          </p>
        )}
      </div>

      {results.length === 0 ? (
        <div className="mx-auto mt-6 max-w-md rounded-2xl border border-dashed bg-card/70 p-6 text-center">
          <p className="font-medium">No plan matches “{query}”</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Need something custom? Email us and we will help.
          </p>
          <a href={buildBuyMailto(null)}>
            <Button className="mt-4" size="sm">
              <Mail className="mr-2 h-4 w-4" />
              Email {BUY_EMAIL}
            </Button>
          </a>
        </div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {results.map((plan) => (
            <article
              key={plan.id}
              className={cn(
                "relative flex flex-col rounded-2xl border bg-card/90 p-5 shadow-sm backdrop-blur transition hover:-translate-y-0.5 hover:shadow-lg",
                plan.popular && "border-primary/50 ring-1 ring-primary/30",
              )}
            >
              {plan.popular && (
                <span className="absolute -top-2.5 left-5 inline-flex items-center gap-1 rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-semibold text-primary-foreground">
                  <Sparkles className="h-3 w-3" /> Most popular
                </span>
              )}
              <h3 className="text-lg font-semibold">{plan.name}</h3>
              <p className="mt-1 min-h-10 text-xs text-muted-foreground">{plan.tagline}</p>
              <p className="mt-3 text-xl font-semibold tracking-tight text-primary">
                {planPriceLabel(plan)}
              </p>
              <ul className="mt-4 flex-1 space-y-2 text-sm">
                {plan.features.map((f) => (
                  <li key={f} className="flex gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              <a href={buildBuyMailto(plan)} className="mt-5 block">
                <Button className="w-full" variant={plan.popular ? "default" : "outline"}>
                  <Mail className="mr-2 h-4 w-4" />
                  Email to buy
                </Button>
              </a>
            </article>
          ))}
        </div>
      )}
      <p className="mt-4 text-center text-xs text-muted-foreground">
        Purchases are handled by email:{" "}
        <a className="font-medium text-primary hover:underline" href={buildBuyMailto(null)}>
          {BUY_EMAIL}
        </a>
      </p>
    </section>
  );
}
