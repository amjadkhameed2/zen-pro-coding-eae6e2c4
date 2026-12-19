// ICD-10-CM Excludes1 conflict detection.
//
// Authoritative data = the free CMS ICD-10-CM Tabular XML. `parseTabularExcludes1`
// extracts every <excludes1> note (category, section and chapter level, inherited
// by all child codes) into pair rules; admins load it through an Upgrade Pack.
// A small built-in seed (high-frequency, well-known pairs) keeps the check useful
// before any pack is loaded.
//
// Excludes1 = "NOT CODED HERE": the two conditions cannot be reported together,
// EXCEPT when they are unrelated (ICD-10-CM Guidelines Sec. I.A.12.a) - so the
// finding asks for clinical clarification rather than silently deleting a code.

export type Excludes1Rule = {
  /** Code / category / range the note belongs to, e.g. "E11" */
  code: string;
  /** Excluded target: code, category, or range "E08-E13". */
  excludes: string;
  note?: string;
};

export type Excludes1Conflict = {
  a: string;
  b: string;
  rule: Excludes1Rule;
  message: string;
};

const norm = (c: string) => c.trim().toUpperCase().replace(/\./g, "");

/** Does `code` (e.g. E1165) fall under pattern (E11, E11.6, E08-E13, E10-)? */
export function codeMatches(code: string, pattern: string): boolean {
  const c = norm(code);
  const pRaw = pattern.trim().toUpperCase().replace(/-$/, "").replace(/\.-$/, "");
  if (pRaw.includes("-")) {
    const [lo, hi] = pRaw.split("-").map((x) => norm(x)) as [string, string];
    if (!lo || !hi) return false;
    const head = c.slice(0, Math.max(lo.length, hi.length));
    const cmp = c.slice(0, lo.length);
    return cmp >= lo && head.slice(0, hi.length) <= hi && c[0] === lo[0];
  }
  return c.startsWith(norm(pRaw));
}

// ---- built-in seed (verified high-frequency pairs; load the CMS XML for completeness) ----
export const BUILTIN_EXCLUDES1: Excludes1Rule[] = [
  // Diabetes categories are mutually exclusive (E08, E09, E10, E11, E13)
  ...["E08", "E09", "E10", "E11", "E13"].flatMap((c) =>
    ["E08", "E09", "E10", "E11", "E13"]
      .filter((o) => o !== c)
      .map((o) => ({
        code: c,
        excludes: o,
        note: "Diabetes mellitus categories are mutually exclusive",
      })),
  ),
  { code: "F32", excludes: "F33", note: "Single-episode vs recurrent depressive disorder" },
  { code: "F33", excludes: "F32", note: "Recurrent vs single-episode depressive disorder" },
  { code: "F32", excludes: "F31", note: "Depressive episode vs bipolar disorder" },
  { code: "F33", excludes: "F31", note: "Recurrent depressive disorder vs bipolar disorder" },
  { code: "J44", excludes: "J43", note: "COPD vs emphysema without chronic bronchitis" },
  {
    code: "I10",
    excludes: "O10-O11",
    note: "Essential hypertension vs hypertension complicating pregnancy",
  },
  { code: "K50", excludes: "K51", note: "Crohn's disease vs ulcerative colitis" },
  { code: "K51", excludes: "K50", note: "Ulcerative colitis vs Crohn's disease" },
];

export function parseTabularExcludes1(xml: string): Excludes1Rule[] {
  // Streaming-ish parse with a stack so child codes inherit parent notes.
  const rules: Excludes1Rule[] = [];
  const tokenRe = /<(\/?)(chapter|section|diag|excludes1|note|name|sectionIndex)\b[^>]*>|([^<]+)/g;
  const stack: Array<{ kind: string; name?: string }> = [];
  let inExcl = false;
  let inNote = false;
  let inName = false;
  let curName = "";
  let noteBuf = "";
  const ctxCode = (): string | undefined => {
    for (let i = stack.length - 1; i >= 0; i--) {
      const n = stack[i]?.name;
      if (n) return n;
    }
    return undefined;
  };
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(xml)) !== null) {
    if (m[3] !== undefined) {
      if (inName) curName += m[3];
      else if (inExcl && inNote) noteBuf += m[3];
      continue;
    }
    const closing = m[1] === "/";
    const tag = m[2]!;
    if (tag === "chapter" || tag === "section" || tag === "diag") {
      if (!closing) stack.push({ kind: tag });
      else stack.pop();
    } else if (tag === "name") {
      if (!closing) {
        inName = true;
        curName = "";
      } else {
        inName = false;
        const top = stack[stack.length - 1];
        if (top && !top.name) top.name = curName.trim(); // first <name> belongs to this element
      }
    } else if (tag === "excludes1") {
      inExcl = !closing;
    } else if (tag === "note" && inExcl) {
      if (!closing) {
        inNote = true;
        noteBuf = "";
      } else {
        inNote = false;
        const owner = ctxCode();
        if (owner) {
          for (const target of extractCodeTargets(noteBuf))
            rules.push({
              code: owner,
              excludes: target,
              note: noteBuf.replace(/\s+/g, " ").trim().slice(0, 200),
            });
        }
      }
    }
  }
  return dedupe(rules);
}

const CODE_TOKEN = "[A-Z]\\d[0-9A-Z]{1,2}(?:\\.[0-9A-Z]{1,4})?(?:\\.-)?";
const TARGET_RE = new RegExp(`\\(?\\b(${CODE_TOKEN}(?:\\s*-\\s*${CODE_TOKEN})?)\\b\\)?`, "g");

export function extractCodeTargets(note: string): string[] {
  const out: string[] = [];
  const stripped = note.replace(/&amp;|&lt;|&gt;/g, " ");
  let m: RegExpExecArray | null;
  while ((m = TARGET_RE.exec(stripped)) !== null) {
    const t = (m[1] ?? "").replace(/\s+/g, "").replace(/\.-$/, "");
    if (t) out.push(t);
  }
  return [...new Set(out)];
}

function dedupe(rules: Excludes1Rule[]): Excludes1Rule[] {
  const seen = new Set<string>();
  return rules.filter((r) => {
    const k = `${r.code}|${r.excludes}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Check every pair of diagnosis codes against the rules (both directions). */
export function findExcludes1Conflicts(
  codes: string[],
  rules: Excludes1Rule[] = BUILTIN_EXCLUDES1,
): Excludes1Conflict[] {
  const uniq = [...new Set(codes.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  const found: Excludes1Conflict[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < uniq.length; i++) {
    for (let j = 0; j < uniq.length; j++) {
      if (i === j) continue;
      const a = uniq[i]!,
        b = uniq[j]!;
      for (const rule of rules) {
        if (codeMatches(a, rule.code) && codeMatches(b, rule.excludes)) {
          // A parent note never excludes a child of its own category (e.g. E11 note vs E11.65).
          if (codeMatches(b, rule.code) && codeMatches(a, rule.code)) continue;
          const key = [a, b].sort().join("|");
          if (seen.has(key)) continue;
          seen.add(key);
          found.push({
            a,
            b,
            rule,
            message: `Excludes1: ${a} cannot be reported with ${b} (note at ${rule.code}: excludes ${rule.excludes}${rule.note ? ` - ${rule.note}` : ""}). Allowed only if the two conditions are unrelated and documented as such (Guidelines I.A.12.a) - otherwise remove one or query the provider.`,
          });
        }
      }
    }
  }
  return found;
}
