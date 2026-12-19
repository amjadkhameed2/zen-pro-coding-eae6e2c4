// Server-only: Admin "Upgrade Pack" zip processing.
//
// A pack is a .zip with a manifest.json at its root (see upgrade-packs/README.md):
//   { "name": "...", "version": "2026.12", "description": "...",
//     "entries": [
//       { "type": "rules",              "kind": "addon_codes", "path": "rules/addon_codes.json" },
//       { "type": "icd10cm_tabular_xml","path": "data/icd10cm_tabular_2027.xml" },
//       { "type": "ncci_mue_csv",       "path": "data/mue.csv" },        // code,max_units,mai,rationale
//       { "type": "ncci_ptp_csv",       "path": "data/ptp.csv" },        // column_1,column_2,modifier,rationale
//       { "type": "prompt",             "key": "orchestrator", "path": "prompts/orchestrator.txt" } ] }
//
// SECURITY: only DATA is applied. Pack contents are never executed, API keys are never read
// from packs, paths are validated (no traversal), sizes are capped. A zip that looks like a full
// project (package.json + src/) is archived for the redeploy workflow, not hot-applied.
import { unzipSync, strFromU8 } from "fflate";
import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseTabularExcludes1 } from "./icd10-excludes";
import { invalidateRules } from "./rules-store.server";
import { getTurso } from "../turso.server";

const MAX_ZIP = 40 * 1024 * 1024;
const MAX_TOTAL = 400 * 1024 * 1024;
const MAX_ENTRIES = 2000;
const PROMPT_KEYS = new Set(["extraction", "orchestrator", "validation"]);
const RULE_KINDS = new Set(["addon_codes", "carc", "rarc"]);

export type PackEntry = { type: string; path: string; kind?: string; key?: string };
export type Manifest = {
  name: string;
  version: string;
  description?: string;
  entries: PackEntry[];
};
export type ApplySummary = {
  kind: "data" | "full_project";
  applied: Array<{ entry: string; detail: string }>;
  skipped: Array<{ entry: string; reason: string }>;
  warnings: string[];
};

const safePath = (p: string) =>
  !p.startsWith("/") && !p.includes("..") && !p.includes("\\") && !/[\0]/.test(p);

export function readZip(buf: Uint8Array): Record<string, Uint8Array> {
  if (buf.byteLength > MAX_ZIP)
    throw new Error(
      `Zip too large (${Math.round(buf.byteLength / 1048576)} MB, limit ${MAX_ZIP / 1048576} MB).`,
    );
  let total = 0;
  let count = 0;
  const files = unzipSync(buf, {
    filter: (f) => {
      count++;
      total += f.originalSize;
      if (count > MAX_ENTRIES) throw new Error("Zip has too many entries.");
      if (total > MAX_TOTAL)
        throw new Error("Zip expands beyond the allowed size (zip-bomb guard).");
      if (!safePath(f.name)) throw new Error(`Unsafe path in zip: ${f.name}`);
      return !f.name.endsWith("/");
    },
  });
  return files;
}

export function parseManifest(files: Record<string, Uint8Array>): Manifest {
  const key = Object.keys(files).find(
    (k) => k.replace(/^[^/]+\//, "") === "manifest.json" || k === "manifest.json",
  );
  if (!key) throw new Error("manifest.json not found at the root of the zip.");
  let m: unknown;
  try {
    m = JSON.parse(strFromU8(files[key]!));
  } catch {
    throw new Error("manifest.json is not valid JSON.");
  }
  const o = m as Partial<Manifest>;
  if (
    !o ||
    typeof o.name !== "string" ||
    typeof o.version !== "string" ||
    !Array.isArray(o.entries)
  )
    throw new Error("manifest.json needs name, version and entries[].");
  for (const e of o.entries)
    if (!e || typeof e.type !== "string" || typeof e.path !== "string" || !safePath(e.path))
      throw new Error(`Invalid manifest entry: ${JSON.stringify(e)}`);
  return o as Manifest;
}

export const looksLikeFullProject = (files: Record<string, Uint8Array>) => {
  const names = Object.keys(files).map((k) => k.replace(/^[^/]+\//, ""));
  return names.includes("package.json") && names.some((n) => n.startsWith("src/"));
};

export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = [];
  let cur: string[] = [],
    field = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      cur.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      cur.push(field);
      field = "";
      if (cur.some((x) => x !== "")) rows.push(cur);
      cur = [];
    } else field += c;
  }
  if (field !== "" || cur.length) {
    cur.push(field);
    if (cur.some((x) => x !== "")) rows.push(cur);
  }
  const head = (rows.shift() ?? []).map((h) =>
    h
      .trim()
      .toLowerCase()
      .replace(/^\uFEFF/, ""),
  );
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tbl = (s: SupabaseClient, n: string) => (s as any).from(n);
const find = (files: Record<string, Uint8Array>, path: string) =>
  files[path] ?? files[Object.keys(files).find((k) => k.endsWith("/" + path)) ?? ""];

export async function applyPack(
  supabase: SupabaseClient,
  userId: string,
  storagePath: string,
  filename: string,
): Promise<{ id: string; status: string; summary: ApplySummary; manifest: Manifest | null }> {
  const dl = await supabase.storage.from("upgrade-packs").download(storagePath);
  if (dl.error || !dl.data)
    throw new Error(`Could not read the uploaded file: ${dl.error?.message ?? "empty"}`);
  const bytes = new Uint8Array(await dl.data.arrayBuffer());
  const hash = sha256(bytes);
  const base = {
    filename,
    sha256: hash,
    size_bytes: bytes.byteLength,
    storage_path: storagePath,
    uploaded_by: userId,
  };

  let files: Record<string, Uint8Array>;
  try {
    files = readZip(bytes);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const { data } = await tbl(supabase, "upgrade_packs")
      .insert({ ...base, name: filename, version: "?", status: "failed", error })
      .select("id")
      .single();
    return {
      id: data?.id as string,
      status: "failed",
      summary: { kind: "data", applied: [], skipped: [], warnings: [error] },
      manifest: null,
    };
  }

  if (looksLikeFullProject(files) && !Object.keys(files).some((k) => k.endsWith("manifest.json"))) {
    const pkg = (() => {
      try {
        return JSON.parse(strFromU8(find(files, "package.json")!));
      } catch {
        return {};
      }
    })() as { name?: string; version?: string };
    const summary: ApplySummary = {
      kind: "full_project",
      applied: [],
      skipped: [],
      warnings: [
        "Full-project zip archived. Source code cannot be hot-swapped on a running server: redeploy this zip (push to Git / publish) to activate it.",
      ],
    };
    const { data } = await tbl(supabase, "upgrade_packs")
      .insert({
        ...base,
        name: pkg.name ?? filename,
        version: pkg.version ?? "?",
        kind: "full_project",
        status: "archived",
        summary,
      })
      .select("id")
      .single();
    return { id: data?.id as string, status: "archived", summary, manifest: null };
  }

  let manifest: Manifest;
  try {
    manifest = parseManifest(files);
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const { data } = await tbl(supabase, "upgrade_packs")
      .insert({ ...base, name: filename, version: "?", status: "failed", error })
      .select("id")
      .single();
    return {
      id: data?.id as string,
      status: "failed",
      summary: { kind: "data", applied: [], skipped: [], warnings: [error] },
      manifest: null,
    };
  }

  const ins = await tbl(supabase, "upgrade_packs")
    .insert({
      ...base,
      name: manifest.name,
      version: manifest.version,
      manifest,
      status: "failed",
      error: "in progress",
    })
    .select("id")
    .single();
  if (ins.error) throw new Error(ins.error.message);
  const packId = ins.data.id as string;
  const summary: ApplySummary = { kind: "data", applied: [], skipped: [], warnings: [] };

  for (const e of manifest.entries) {
    const label = `${e.type}:${e.path}`;
    try {
      const raw = find(files, e.path);
      if (!raw) {
        summary.skipped.push({ entry: label, reason: "file not found in zip" });
        continue;
      }
      const text = () => strFromU8(raw);
      if (e.type === "rules") {
        if (!e.kind || !RULE_KINDS.has(e.kind)) {
          summary.skipped.push({
            entry: label,
            reason: `unknown rules kind (${[...RULE_KINDS].join(", ")})`,
          });
          continue;
        }
        const data = JSON.parse(text());
        if (!Array.isArray(data) && typeof data !== "object")
          throw new Error("rules JSON must be an array/object");
        await tbl(supabase, "rule_packs")
          .update({ active: false })
          .eq("kind", e.kind)
          .eq("active", true);
        const r = await tbl(supabase, "rule_packs").insert({
          pack_id: packId,
          kind: e.kind,
          data,
          active: true,
        });
        if (r.error) throw new Error(r.error.message);
        summary.applied.push({
          entry: label,
          detail: `${e.kind}: ${Array.isArray(data) ? data.length : Object.keys(data).length} item(s)`,
        });
      } else if (e.type === "icd10cm_tabular_xml") {
        const rules = parseTabularExcludes1(text());
        if (!rules.length) {
          summary.skipped.push({ entry: label, reason: "no <excludes1> notes found" });
          continue;
        }
        await tbl(supabase, "icd10_excludes1").update({ active: false }).eq("active", true);
        for (let i = 0; i < rules.length; i += 1000) {
          const r = await tbl(supabase, "icd10_excludes1").insert(
            rules.slice(i, i + 1000).map((x) => ({
              pack_id: packId,
              code: x.code,
              excludes: x.excludes,
              note: x.note ?? null,
              active: true,
            })),
          );
          if (r.error) throw new Error(r.error.message);
        }
        summary.applied.push({ entry: label, detail: `${rules.length} Excludes1 rule(s)` });
      } else if (e.type === "ncci_mue_csv" || e.type === "ncci_ptp_csv") {
        const turso = await getTurso();
        if (!turso) {
          summary.skipped.push({
            entry: label,
            reason: "Turso is not configured (Admin → Integrations)",
          });
          continue;
        }
        const rows = parseCsv(text());
        if (e.type === "ncci_mue_csv") {
          const valid = rows.filter((r) => r["code"] && Number.isFinite(Number(r["max_units"])));
          for (let i = 0; i < valid.length; i += 400) {
            const chunk = valid.slice(i, i + 400);
            await turso.batch(
              chunk.flatMap((r) => [
                {
                  sql: "DELETE FROM ncci_mue_limits WHERE code = ?",
                  args: [r["code"]!.toUpperCase()],
                },
                {
                  sql: "INSERT INTO ncci_mue_limits (code, max_units, mai, rationale) VALUES (?, ?, ?, ?)",
                  args: [
                    r["code"]!.toUpperCase(),
                    Number(r["max_units"]),
                    r["mai"] ?? "",
                    r["rationale"] ?? "",
                  ],
                },
              ]),
              "write",
            );
          }
          summary.applied.push({
            entry: label,
            detail: `${valid.length} MUE row(s) upserted into Turso (not rolled back by 'Rollback')`,
          });
        } else {
          const valid = rows.filter((r) => r["column_1"] && r["column_2"]);
          for (let i = 0; i < valid.length; i += 400) {
            const chunk = valid.slice(i, i + 400);
            await turso.batch(
              chunk.flatMap((r) => [
                {
                  sql: "DELETE FROM ncci_ptp_edits WHERE column_1 = ? AND column_2 = ?",
                  args: [r["column_1"]!.toUpperCase(), r["column_2"]!.toUpperCase()],
                },
                {
                  sql: "INSERT INTO ncci_ptp_edits (column_1, column_2, modifier, rationale) VALUES (?, ?, ?, ?)",
                  args: [
                    r["column_1"]!.toUpperCase(),
                    r["column_2"]!.toUpperCase(),
                    r["modifier"] ?? "",
                    r["rationale"] ?? "",
                  ],
                },
              ]),
              "write",
            );
          }
          summary.applied.push({
            entry: label,
            detail: `${valid.length} PTP row(s) upserted into Turso (not rolled back by 'Rollback')`,
          });
        }
      } else if (e.type === "prompt") {
        if (!e.key || !PROMPT_KEYS.has(e.key)) {
          summary.skipped.push({
            entry: label,
            reason: `prompt key must be one of ${[...PROMPT_KEYS].join(", ")}`,
          });
          continue;
        }
        const content = text();
        if (content.length < 200) {
          summary.skipped.push({ entry: label, reason: "prompt too short (<200 chars) - refused" });
          continue;
        }
        const r = await tbl(supabase, "prompt_overrides").upsert({
          key: e.key,
          content,
          pack_id: packId,
          active: true,
          updated_at: new Date().toISOString(),
        });
        if (r.error) throw new Error(r.error.message);
        summary.applied.push({
          entry: label,
          detail: `${e.key} prompt override (${content.length} chars)`,
        });
      } else {
        summary.skipped.push({ entry: label, reason: "unknown entry type" });
      }
    } catch (err) {
      summary.skipped.push({
        entry: label,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const status = summary.applied.length > 0 ? "applied" : "failed";
  await tbl(supabase, "upgrade_packs")
    .update({
      status,
      summary,
      error: status === "failed" ? "nothing applied" : null,
      applied_at: new Date().toISOString(),
    })
    .eq("id", packId);
  invalidateRules();
  return { id: packId, status, summary, manifest };
}

export async function rollbackPack(supabase: SupabaseClient, packId: string): Promise<void> {
  await tbl(supabase, "rule_packs").update({ active: false }).eq("pack_id", packId);
  await tbl(supabase, "icd10_excludes1").update({ active: false }).eq("pack_id", packId);
  await tbl(supabase, "prompt_overrides").update({ active: false }).eq("pack_id", packId);
  // Re-activate the most recent previous version of each rule kind / excludes set.
  const { data: kinds } = await tbl(supabase, "rule_packs").select("kind").eq("pack_id", packId);
  for (const k of (kinds ?? []) as Array<{ kind: string }>) {
    const { data: prev } = await tbl(supabase, "rule_packs")
      .select("id")
      .eq("kind", k.kind)
      .neq("pack_id", packId)
      .order("created_at", { ascending: false })
      .limit(1);
    if (prev?.[0]) await tbl(supabase, "rule_packs").update({ active: true }).eq("id", prev[0].id);
  }
  await tbl(supabase, "upgrade_packs").update({ status: "rolled_back" }).eq("id", packId);
  invalidateRules();
}
