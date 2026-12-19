// Pure helpers that organise cases into Year / Month / Date / Patient folders.
// Nothing here touches the database: the tree is derived from fields that already exist on `cases`
// (patient_ref, date_of_service, created_at).

export type FolderCase = {
  id: string;
  title: string;
  patient_ref: string | null;
  document_number?: string | null;
  date_of_service: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  payer?: string | null;
  specialty?: string | null;
  status: string;
};

export const UNASSIGNED_PATIENT = "Unassigned patient";
export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

export type PatientFolder = { key: string; name: string; cases: FolderCase[] };
export type DateFolder = {
  key: string;
  name: string;
  patients: PatientFolder[];
  caseCount: number;
};
export type MonthFolder = { key: string; name: string; dates: DateFolder[]; caseCount: number };
export type YearFolder = { key: string; name: string; months: MonthFolder[]; caseCount: number };

/** Remove characters that are illegal in file/folder names and collapse whitespace. */
export function safeFolderName(raw: string, fallback = "Unnamed"): string {
  const cleaned = raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .trim()
    .slice(0, 80);
  return cleaned || fallback;
}

export function patientName(c: Pick<FolderCase, "patient_ref">): string {
  const n = (c.patient_ref ?? "").trim();
  return n || UNASSIGNED_PATIENT;
}

/** Parse YYYY-MM-DD (or ISO timestamp) without timezone drift. Returns null for invalid input. */
export function parseYmd(
  value: string | null | undefined,
): { y: number; m: number; d: number } | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return { y, m: mo, d };
}

/** The date a case is filed under: date of service when known, otherwise the upload date. */
export function folderDateOf(c: Pick<FolderCase, "date_of_service" | "created_at" | "updated_at">) {
  return parseYmd(c.date_of_service) ?? parseYmd(c.created_at) ?? parseYmd(c.updated_at) ?? null;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Folder segments for one case, e.g. ["2026", "12 - December", "2026-12-19", "Jane Doe"]. */
export function folderSegments(c: FolderCase): string[] {
  const ymd = folderDateOf(c);
  const patient = safeFolderName(patientName(c), UNASSIGNED_PATIENT);
  if (!ymd) return ["Undated", patient];
  return [
    String(ymd.y),
    `${pad(ymd.m)} - ${MONTH_NAMES[ymd.m - 1]}`,
    `${ymd.y}-${pad(ymd.m)}-${pad(ymd.d)}`,
    patient,
  ];
}

export function folderPath(c: FolderCase): string {
  return folderSegments(c).join("/");
}

/** Case-insensitive search over patient, title, doc number, payer, specialty and the folder path itself. */
export function filterCases(cases: FolderCase[], query: string): FolderCase[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return cases;
  return cases.filter((c) => {
    const hay = [
      patientName(c),
      c.title,
      c.document_number ?? "",
      c.payer ?? "",
      c.specialty ?? "",
      c.status,
      folderPath(c),
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

/** Build Year -> Month -> Date -> Patient tree. Newest first; patients A-Z. */
export function buildFolderTree(cases: FolderCase[]): YearFolder[] {
  const years = new Map<string, Map<string, Map<string, Map<string, FolderCase[]>>>>();
  for (const c of cases) {
    const [y, mo, d, p] =
      folderSegments(c).length === 2
        ? [folderSegments(c)[0]!, "—", "—", folderSegments(c)[1]!]
        : (folderSegments(c) as [string, string, string, string]);
    if (!years.has(y)) years.set(y, new Map());
    const months = years.get(y)!;
    if (!months.has(mo)) months.set(mo, new Map());
    const dates = months.get(mo)!;
    if (!dates.has(d)) dates.set(d, new Map());
    const patients = dates.get(d)!;
    if (!patients.has(p)) patients.set(p, []);
    patients.get(p)!.push(c);
  }

  const desc = (a: string, b: string) => b.localeCompare(a);
  const out: YearFolder[] = [];
  for (const y of [...years.keys()].sort(desc)) {
    const months: MonthFolder[] = [];
    for (const mo of [...years.get(y)!.keys()].sort(desc)) {
      const dates: DateFolder[] = [];
      for (const d of [...years.get(y)!.get(mo)!.keys()].sort(desc)) {
        const pm = years.get(y)!.get(mo)!.get(d)!;
        const patients: PatientFolder[] = [...pm.keys()]
          .sort((a, b) => a.localeCompare(b))
          .map((name) => ({
            key: `${y}/${mo}/${d}/${name}`,
            name,
            cases: pm.get(name)!,
          }));
        dates.push({
          key: `${y}/${mo}/${d}`,
          name: d,
          patients,
          caseCount: patients.reduce((n, p) => n + p.cases.length, 0),
        });
      }
      months.push({
        key: `${y}/${mo}`,
        name: mo,
        dates,
        caseCount: dates.reduce((n, d) => n + d.caseCount, 0),
      });
    }
    out.push({
      key: y,
      name: y,
      months,
      caseCount: months.reduce((n, m) => n + m.caseCount, 0),
    });
  }
  return out;
}

export function countPatients(cases: FolderCase[]): number {
  return new Set(cases.map((c) => patientName(c).toLowerCase())).size;
}

/** Make file names unique inside one ZIP folder: "a.pdf", "a (2).pdf", ... */
export function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) {
    taken.add(name);
    return name;
  }
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let i = 2;
  while (taken.has(`${base} (${i})${ext}`)) i++;
  const next = `${base} (${i})${ext}`;
  taken.add(next);
  return next;
}
