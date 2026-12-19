// Local synonym -> canonical concept dictionary (works with no API key).
// SNOMED CT IDs below are the international-edition concept ids for the
// canonical clinical findings/disorders. Unknown terms fall through to the
// UMLS lookup (needs the free UMLS key) and finally to a normalised string.

export type Concept = {
  canonical: string;
  snomed: string | null;
  source: "local" | "umls" | "text";
};

const ENTRIES: Array<{ canonical: string; snomed: string; synonyms: string[] }> = [
  {
    canonical: "hypertensive disorder",
    snomed: "38341003",
    synonyms: [
      "htn",
      "hypertension",
      "high blood pressure",
      "elevated blood pressure",
      "essential hypertension",
    ],
  },
  {
    canonical: "diabetes mellitus",
    snomed: "73211009",
    synonyms: ["dm", "diabetes", "diabetes mellitus"],
  },
  {
    canonical: "type 2 diabetes mellitus",
    snomed: "44054006",
    synonyms: [
      "t2dm",
      "dm2",
      "dm type 2",
      "type 2 dm",
      "type ii diabetes",
      "type 2 diabetes",
      "niddm",
    ],
  },
  {
    canonical: "type 1 diabetes mellitus",
    snomed: "46635009",
    synonyms: ["t1dm", "dm1", "type 1 dm", "type i diabetes", "type 1 diabetes", "iddm"],
  },
  {
    canonical: "chest pain",
    snomed: "29857009",
    synonyms: ["cp", "chest pain", "chest discomfort"],
  },
  {
    canonical: "dyspnea",
    snomed: "267036007",
    synonyms: ["sob", "shortness of breath", "dyspnea", "dyspnoea", "difficulty breathing"],
  },
  {
    canonical: "myocardial infarction",
    snomed: "22298006",
    synonyms: ["mi", "heart attack", "myocardial infarction", "stemi", "nstemi"],
  },
  {
    canonical: "coronary arteriosclerosis",
    snomed: "53741008",
    synonyms: ["cad", "coronary artery disease", "coronary atherosclerosis", "ascvd"],
  },
  {
    canonical: "pulmonary embolism",
    snomed: "59282003",
    synonyms: ["pe", "pulmonary embolism", "pulmonary embolus"],
  },
  {
    canonical: "deep vein thrombosis",
    snomed: "128053003",
    synonyms: ["dvt", "deep vein thrombosis", "deep venous thrombosis"],
  },
  { canonical: "asthma", snomed: "195967001", synonyms: ["asthma", "reactive airway disease"] },
  {
    canonical: "chronic obstructive lung disease",
    snomed: "13645005",
    synonyms: ["copd", "chronic obstructive pulmonary disease"],
  },
  {
    canonical: "hyperlipidemia",
    snomed: "55822004",
    synonyms: ["hld", "hyperlipidemia", "dyslipidemia", "high cholesterol", "hypercholesterolemia"],
  },
  {
    canonical: "hypothyroidism",
    snomed: "40930008",
    synonyms: ["hypothyroidism", "hypothyroid", "low thyroid"],
  },
  {
    canonical: "major depressive disorder",
    snomed: "370143000",
    synonyms: ["mdd", "major depression", "major depressive disorder", "depression"],
  },
  {
    canonical: "anxiety disorder",
    snomed: "197480006",
    synonyms: ["anxiety", "anxiety disorder", "gad"],
  },
  { canonical: "cough", snomed: "49727002", synonyms: ["cough"] },
  { canonical: "fever", snomed: "386661006", synonyms: ["fever", "febrile", "pyrexia"] },
  { canonical: "headache", snomed: "25064002", synonyms: ["ha", "headache", "cephalgia"] },
  {
    canonical: "low back pain",
    snomed: "279039007",
    synonyms: ["lbp", "low back pain", "lumbago"],
  },
  {
    canonical: "pain in knee",
    snomed: "30989003",
    synonyms: ["knee pain", "pain in knee", "gonalgia"],
  },
  {
    canonical: "urinary tract infectious disease",
    snomed: "68566005",
    synonyms: ["uti", "urinary tract infection"],
  },
  { canonical: "pneumonia", snomed: "233604007", synonyms: ["pna", "pneumonia"] },
  {
    canonical: "heart failure",
    snomed: "84114007",
    synonyms: ["hf", "chf", "heart failure", "congestive heart failure"],
  },
  {
    canonical: "atrial fibrillation",
    snomed: "49436004",
    synonyms: ["afib", "af", "a-fib", "atrial fibrillation"],
  },
  {
    canonical: "chronic kidney disease",
    snomed: "709044004",
    synonyms: ["ckd", "chronic kidney disease", "chronic renal failure"],
  },
  { canonical: "obesity", snomed: "414916001", synonyms: ["obesity", "obese"] },
  { canonical: "anemia", snomed: "271737000", synonyms: ["anemia", "anaemia"] },
  {
    canonical: "gastroesophageal reflux disease",
    snomed: "235595009",
    synonyms: ["gerd", "acid reflux", "reflux", "gastroesophageal reflux disease"],
  },
  {
    canonical: "osteoarthritis",
    snomed: "396275006",
    synonyms: ["oa", "osteoarthritis", "degenerative joint disease", "djd"],
  },
  {
    canonical: "cerebrovascular accident",
    snomed: "230690007",
    synonyms: ["cva", "stroke", "cerebrovascular accident"],
  },
  { canonical: "nausea", snomed: "422587007", synonyms: ["nausea"] },
  {
    canonical: "abdominal pain",
    snomed: "21522001",
    synonyms: ["abd pain", "abdominal pain", "stomach pain"],
  },
  { canonical: "edema", snomed: "267038008", synonyms: ["edema", "oedema", "swelling"] },
  {
    canonical: "dizziness",
    snomed: "404640003",
    synonyms: ["dizziness", "dizzy", "lightheadedness"],
  },
  { canonical: "sepsis", snomed: "91302008", synonyms: ["sepsis", "septicemia"] },
  { canonical: "cellulitis", snomed: "128045006", synonyms: ["cellulitis"] },
  { canonical: "fatigue", snomed: "84229001", synonyms: ["fatigue", "tiredness"] },
  { canonical: "back pain", snomed: "161891005", synonyms: ["back pain", "backache"] },
  { canonical: "pharyngitis", snomed: "405737000", synonyms: ["pharyngitis", "sore throat"] },
  { canonical: "hypotension", snomed: "45007003", synonyms: ["hypotension", "low blood pressure"] },
  { canonical: "tachycardia", snomed: "3424008", synonyms: ["tachycardia"] },
];

const INDEX = new Map<string, { canonical: string; snomed: string }>();
for (const e of ENTRIES)
  for (const s of [e.canonical, ...e.synonyms])
    INDEX.set(s.toLowerCase(), { canonical: e.canonical, snomed: e.snomed });

export const cleanTerm = (t: string) =>
  t
    .toLowerCase()
    .replace(/\b(acute|chronic|unspecified|nos|history of|status post)\b/g, (m) =>
      m === "acute" || m === "chronic" ? m : "",
    )
    .replace(/[^a-z0-9/\- ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export function localConcept(term: string): Concept | null {
  const key = term
    .toLowerCase()
    .replace(/[^a-z0-9/\- ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const hit = INDEX.get(key);
  return hit ? { canonical: hit.canonical, snomed: hit.snomed, source: "local" } : null;
}

export function textConcept(term: string): Concept {
  return { canonical: cleanTerm(term) || term.toLowerCase(), snomed: null, source: "text" };
}

export const LOCAL_CONCEPT_COUNT = ENTRIES.length;
