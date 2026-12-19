// CPT add-on code (+) dependency check: an add-on code is never reported alone -
// at least one of its listed primary codes must be on the same claim.
//
// Built-in seed = well-known, stable add-on relationships. The complete list is
// the CMS "Add-on Code Edits" file - load it through an Upgrade Pack (rules kind
// `addon_codes`) and it is merged over this seed.

export type AddOnRule = { addon: string; primaries: string[]; note?: string };

export const BUILTIN_ADDONS: AddOnRule[] = [
  // Critical care & prolonged E/M
  { addon: "99292", primaries: ["99291"], note: "Critical care, each additional 30 minutes" },
  {
    addon: "99417",
    primaries: ["99205", "99215"],
    note: "Prolonged outpatient E/M (CPT); Medicare uses G2212",
  },
  { addon: "G2212", primaries: ["99205", "99215"], note: "Medicare prolonged outpatient E/M" },
  {
    addon: "99418",
    primaries: ["99223", "99233", "99236", "99255", "99306", "99310"],
    note: "Prolonged inpatient E/M",
  },
  {
    addon: "99415",
    primaries: ["99212", "99213", "99214", "99215"],
    note: "Prolonged clinical staff service, first hour",
  },
  {
    addon: "99416",
    primaries: ["99415"],
    note: "Prolonged clinical staff service, each additional 30 minutes",
  },

  // Immunization administration add-ons
  {
    addon: "90461",
    primaries: ["90460"],
    note: "Immunization admin with counseling, each additional vaccine/toxoid component",
  },
  {
    addon: "90472",
    primaries: ["90471", "90473"],
    note: "Immunization admin, each additional vaccine (percutaneous/IM/SQ)",
  },
  {
    addon: "90474",
    primaries: ["90471", "90473"],
    note: "Immunization admin, each additional vaccine (intranasal/oral)",
  },

  // Integumentary & Mohs
  { addon: "11001", primaries: ["11000"], note: "Debridement of extensive eczematous skin" },
  { addon: "11008", primaries: ["11004", "11005", "11006"] },
  {
    addon: "11045",
    primaries: ["11042"],
    note: "Debridement, subcutaneous tissue, each additional 20 sq cm",
  },
  {
    addon: "11046",
    primaries: ["11043"],
    note: "Debridement, muscle and/or fascia, each additional 20 sq cm",
  },
  { addon: "11047", primaries: ["11044"], note: "Debridement, bone, each additional 20 sq cm" },
  { addon: "11103", primaries: ["11102"], note: "Tangential skin biopsy, each additional lesion" },
  { addon: "11105", primaries: ["11104"], note: "Punch skin biopsy, each additional lesion" },
  { addon: "11107", primaries: ["11106"], note: "Incisional skin biopsy, each additional lesion" },
  { addon: "15003", primaries: ["15002"] },
  { addon: "15005", primaries: ["15004"] },
  { addon: "15101", primaries: ["15100"] },
  { addon: "15111", primaries: ["15110"] },
  { addon: "15121", primaries: ["15120"] },
  { addon: "15201", primaries: ["15200"] },
  { addon: "15221", primaries: ["15220"] },
  { addon: "15261", primaries: ["15260"] },
  { addon: "17003", primaries: ["17000"], note: "Destruction premalignant lesions 2-14" },
  { addon: "17312", primaries: ["17311"], note: "Mohs each additional stage, head/neck" },
  { addon: "17314", primaries: ["17313"], note: "Mohs each additional stage, trunk/extremities" },
  { addon: "17315", primaries: ["17311", "17313"], note: "Mohs each additional block" },

  // Spine & pain management
  { addon: "22552", primaries: ["22551"] },
  { addon: "64484", primaries: ["64483"], note: "Transforaminal epidural, each additional level" },
  { addon: "64491", primaries: ["64490"] },
  { addon: "64492", primaries: ["64490", "64491"] },
  { addon: "64494", primaries: ["64493"] },
  { addon: "64495", primaries: ["64493", "64494"] },

  // Infusions, psychiatry & sedation
  {
    addon: "96361",
    primaries: ["96360", "96365", "96409", "96413"],
    note: "IV hydration infusion, each additional hour",
  },
  { addon: "96366", primaries: ["96365"], note: "Each additional hour therapeutic infusion" },
  {
    addon: "96367",
    primaries: ["96365", "96374", "96409", "96413"],
    note: "Additional sequential infusion of a new substance/drug",
  },
  { addon: "96368", primaries: ["96365", "96374", "96409", "96413"], note: "Concurrent infusion" },
  {
    addon: "96375",
    primaries: ["96365", "96374", "96409", "96413"],
    note: "Each additional sequential IV push of a new substance/drug",
  },
  { addon: "96415", primaries: ["96413"], note: "Chemo infusion, each additional hour" },
  { addon: "96411", primaries: ["96409"], note: "Chemo IV push, each additional drug" },
  {
    addon: "90785",
    primaries: ["90791", "90792", "90832", "90834", "90837", "90853"],
    note: "Interactive complexity",
  },
  {
    addon: "99153",
    primaries: ["99152", "99155", "99156"],
    note: "Moderate sedation, each additional 15 min",
  },
];

const HEURISTIC =
  /\b(each\s+additional|list\s+separately\s+in\s+addition\s+to\s+(?:the\s+)?(?:code\s+for\s+)?(?:the\s+)?primary|add-?on\s+code)\b/i;

export type AddOnFinding = {
  line?: number | null;
  code: string;
  severity: "error" | "warning";
  message: string;
  primaries?: string[];
};

export function mergeAddOnRules(extra: AddOnRule[] = []): Map<string, AddOnRule> {
  const map = new Map<string, AddOnRule>();
  for (const r of [...BUILTIN_ADDONS, ...extra]) {
    map.set(r.addon.toUpperCase(), {
      ...r,
      addon: r.addon.toUpperCase(),
      primaries: r.primaries.map((p) => p.toUpperCase()),
    });
  }
  return map;
}

export function checkAddOnCodes(
  lines: Array<{
    line?: number | null;
    code: string;
    description?: string | null;
    modifiers?: string[];
  }>,
  extraRules: AddOnRule[] = [],
): AddOnFinding[] {
  const rules = mergeAddOnRules(extraRules);
  const present = new Set(lines.map((l) => l.code.toUpperCase()));
  const out: AddOnFinding[] = [];
  for (const l of lines) {
    const code = l.code.toUpperCase();
    const rule = rules.get(code);
    if (rule) {
      if (!rule.primaries.some((p) => present.has(p))) {
        out.push({
          line: l.line ?? null,
          code,
          severity: "error",
          primaries: rule.primaries,
          message: `Add-on code ${code} has no primary procedure on the claim (needs one of: ${rule.primaries.join(", ")}). Add-on codes are rejected when billed alone.`,
        });
      }
      // Modifier 51 never applies to add-on codes.
      if ((l.modifiers ?? []).includes("51")) {
        out.push({
          line: l.line ?? null,
          code,
          severity: "warning",
          message: `Modifier 51 is not appended to add-on code ${code}.`,
        });
      }
    } else if (l.description && HEURISTIC.test(l.description) && /^\d{5}$/.test(code)) {
      // Not in the list but the descriptor says add-on: warn so the list gets extended.
      out.push({
        line: l.line ?? null,
        code,
        severity: "warning",
        message: `${code} reads like an add-on code ("${l.description.slice(0, 80)}") but its primary code is not in the add-on table - confirm a parent procedure is on the claim.`,
      });
    }
  }
  return out;
}
