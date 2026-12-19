// Paid plan catalogue + "buy by email" helper. Edit this one file to change what the
// login page, landing page and plan search show.
//
// Prices are intentionally left empty (`price: null` => "Request a quote") because no price
// list was provided. Put your real price in `price` (e.g. "$49 / user / month") and it will
// appear everywhere automatically.

export const BUY_EMAIL = "samdevid02062023@gmail.com";

export type Plan = {
  id: string;
  name: string;
  tagline: string;
  /** Display price, e.g. "$99 / month". null => "Request a quote". */
  price: string | null;
  popular?: boolean;
  features: string[];
  /** Extra search keywords (not displayed). */
  keywords?: string[];
};

export const PLANS: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    tagline: "For solo coders and small clinics getting started with AI coding.",
    price: null,
    features: [
      "1 user seat",
      "AI ICD-10-CM, CPT and HCPCS coding with evidence quotes",
      "OCR for PDFs, scans and images",
      "Patient folders organised by Year / Month / Date / Patient",
      "Printable CMS-1500 claim preview",
      "Email support",
    ],
    keywords: ["solo", "small", "single user", "basic", "cms-1500"],
  },
  {
    id: "professional",
    name: "Professional",
    tagline: "For busy practices that need claim scrubbing and team workflows.",
    price: null,
    popular: true,
    features: [
      "Up to 10 user seats",
      "Everything in Starter",
      "Claim scrubbing: NCCI, MUE, Excludes1, add-on and E/M MDM checks",
      "Medicare LCD / NCD coverage checks",
      "ERA / denial review and learning memory",
      "ZIP export of patient folders",
      "Priority email support",
    ],
    keywords: ["team", "practice", "scrub", "denial", "era", "medicare", "lcd", "ncd", "ncci"],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    tagline: "For billing companies and multi-practice groups.",
    price: null,
    features: [
      "Unlimited seats and practices",
      "Everything in Professional",
      "Practice-level data separation and admin approval controls",
      "Upgrade packs: custom rules, payer policies and code sets",
      "Audit logs and compliance reporting",
      "Onboarding and dedicated support",
    ],
    keywords: ["billing company", "multi practice", "admin", "audit", "custom", "unlimited"],
  },
];

export function planPriceLabel(plan: Plan): string {
  return plan.price ?? "Request a quote";
}

/** mailto: link that opens the buyer's email app with a ready-to-send purchase request. */
export function buildBuyMailto(plan?: Pick<Plan, "name"> | null): string {
  const subject = plan
    ? `ZenPro Coding - I want to buy the ${plan.name} plan`
    : "ZenPro Coding - Plan enquiry";
  const body = [
    "Hello,",
    "",
    plan
      ? `I would like to buy the ${plan.name} plan for ZenPro Coding.`
      : "I would like to know more about the ZenPro Coding paid plans.",
    "",
    "Name:",
    "Practice / company:",
    "Number of users:",
    "Phone (optional):",
    "",
    "Thank you.",
  ].join("\n");
  return `mailto:${BUY_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** Case-insensitive search across plan name, tagline, price, features and keywords. */
export function searchPlans(query: string, plans: Plan[] = PLANS): Plan[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (terms.length === 0) return plans;
  return plans.filter((p) => {
    const hay = [p.name, p.tagline, planPriceLabel(p), ...p.features, ...(p.keywords ?? [])]
      .join(" ")
      .toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}
