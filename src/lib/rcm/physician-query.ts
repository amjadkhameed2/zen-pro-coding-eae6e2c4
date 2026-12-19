// Non-leading physician query templates (AHIMA/ACDIS compliant style: open or
// multiple-choice with "other / unable to determine", never suggesting an answer
// for reimbursement reasons).

export type DocGap = {
  severity?: string;
  issue?: string;
  description?: string;
  code?: string;
  field?: string;
  query?: string;
};

export type PhysicianQuery = {
  topic: string;
  question: string;
  options: string[];
  evidence?: string;
};

const OPEN = ["Other (please specify)", "Unable to determine"];

export function queryForGap(gap: DocGap): PhysicianQuery | null {
  const text = `${gap.field ?? ""} ${gap.issue ?? ""} ${gap.description ?? ""}`.toLowerCase();
  const evidence = gap.description ?? gap.issue;
  if (/lateral|left|right|bilateral/.test(text))
    return {
      topic: "Laterality",
      question: "Please clarify the laterality of the condition/procedure documented.",
      options: ["Left", "Right", "Bilateral", ...OPEN],
      ...(evidence ? { evidence } : {}),
    };
  if (/acuity|acute|chronic|exacerbat/.test(text))
    return {
      topic: "Acuity",
      question: "Please clarify the acuity of the documented condition.",
      options: ["Acute", "Chronic", "Acute on chronic", ...OPEN],
      ...(evidence ? { evidence } : {}),
    };
  if (/type\b.*diabet|diabet.*type|\bdm\b/.test(text))
    return {
      topic: "Diabetes type / complications",
      question:
        "Please clarify the type of diabetes and any associated complications or manifestations being managed.",
      options: ["Type 1", "Type 2", "Secondary / other (specify)", ...OPEN],
      ...(evidence ? { evidence } : {}),
    };
  if (/7th|seventh|encounter type|initial|subsequent|sequela/.test(text))
    return {
      topic: "Episode of care",
      question: "Please clarify the episode of care for this injury/condition.",
      options: [
        "Initial encounter (active treatment)",
        "Subsequent encounter (healing/recovery)",
        "Sequela",
        ...OPEN,
      ],
      ...(evidence ? { evidence } : {}),
    };
  if (/time|duration|minutes/.test(text))
    return {
      topic: "Total time",
      question:
        "If time was used to select the visit level, please document total time personally spent on the date of the encounter and the activities included.",
      options: [],
      ...(evidence ? { evidence } : {}),
    };
  if (/medical necessity|indication|reason for/.test(text))
    return {
      topic: "Medical necessity",
      question:
        "Please document the clinical indication / diagnosis that supports the service performed.",
      options: [],
      ...(evidence ? { evidence } : {}),
    };
  if (/specific|unspecified|etiology|cause|site|stage/.test(text))
    return {
      topic: "Specificity",
      question:
        "Please provide additional specificity (site, stage, etiology or cause) for the documented condition, if clinically known.",
      options: ["Specify:", ...OPEN],
      ...(evidence ? { evidence } : {}),
    };
  return gap.query
    ? {
        topic: "Clarification",
        question: gap.query,
        options: OPEN,
        ...(evidence ? { evidence } : {}),
      }
    : null;
}

export function buildPhysicianQueries(gaps: DocGap[]): PhysicianQuery[] {
  const seen = new Set<string>();
  const out: PhysicianQuery[] = [];
  for (const g of gaps) {
    const q = queryForGap(g);
    if (!q) continue;
    const key = `${q.topic}|${q.evidence ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}
