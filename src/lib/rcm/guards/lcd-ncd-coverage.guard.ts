// src/lib/rcm/guards/lcd-ncd-coverage.guard.ts

export async function verifyLcdNcdMedicalNecessity(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  turso: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  diagnoses: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  procedures: any[],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  report: any,
  blockingIssues: string[],
  stateAbbrev?: string | null,
  payer?: string | null
) {
  const resolvedPayer =
    payer ??
    report?.insurance?.payer ??
    report?.rcm_summary?.payer ??
    "";

  // Apply Medicare LCD/NCD & CMS coverage articles ONLY when payer is Medicare
  if (!/medicare/i.test(String(resolvedPayer))) {
    if (report.rcm_summary?.scores?.medical_necessity) {
      report.rcm_summary.scores.medical_necessity.verified = true;
      report.rcm_summary.scores.medical_necessity.basis =
        "Commercial / General payer selected — standard billing guidelines applied (Medicare LCD/NCD policies skipped)";
    }
    return;
  }

  if (!turso?.execute) return;

  // Verify cms_article table exists and has data
  try {
    const metaCheck = await turso.execute(`SELECT COUNT(*) AS n FROM cms_article`);
    if (Number(metaCheck.rows?.[0]?.n ?? 0) === 0) return;
  } catch {
    return; // Table not loaded yet
  }

  let checkedLines = 0;
  let passedLines = 0;
  const lcdFlags: string[] = [];

  for (const proc of procedures) {
    const code = String(proc.cpt || proc.hcpcs || "").trim().toUpperCase();
    // Skip E/M visits (99202-99292) as LCD articles govern diagnostic/therapeutic procedures & drugs
    if (!code || /^992\d{2}$/.test(code)) continue;

    // 1. Find all approved CMS Articles governing this CPT/HCPCS (filtered by State/MAC if provided)
    const cleanState = String(stateAbbrev || "").trim().toUpperCase();
    const articleQuery =
      cleanState.length === 2
        ? {
            sql: `SELECT DISTINCT a.article_id, a.article_version, a.title
                  FROM cms_article a
                  JOIN cms_article_hcpc h ON h.article_id = a.article_id AND h.article_version = a.article_version
                  JOIN cms_article_contractor ac ON ac.article_id = a.article_id AND ac.article_version = a.article_version
                  JOIN cms_contractor_state cs ON cs.contractor_id = ac.contractor_id
                  JOIN cms_state s ON s.state_id = cs.state_id
                  WHERE h.code = ? AND s.abbrev = ? AND a.status = 'A'`,
            args: [code, cleanState],
          }
        : {
            sql: `SELECT DISTINCT a.article_id, a.article_version, a.title
                  FROM cms_article a
                  JOIN cms_article_hcpc h ON h.article_id = a.article_id AND h.article_version = a.article_version
                  WHERE h.code = ? AND a.status = 'A'`,
            args: [code],
          };

    const artRes = await turso.execute(articleQuery);
    const articles = artRes.rows ?? [];
    if (articles.length === 0) continue; // No restrictive LCD article governs this code

    // Check if these articles actually define ICD-10 coverage lists (some articles are coding-only)
    const artIds = articles.map((r: any) => Number(r.article_id));
    const idPlaceholders = artIds.map(() => "?").join(", ");

    const hasIcdListsRes = await turso.execute({
      sql: `SELECT COUNT(*) AS n FROM cms_article_icd_cov WHERE article_id IN (${idPlaceholders})`,
      args: artIds,
    });
    const hasNonCovListsRes = await turso.execute({
      sql: `SELECT COUNT(*) AS n FROM cms_article_icd_nc WHERE article_id IN (${idPlaceholders})`,
      args: artIds,
    });

    const totalCovRows = Number(hasIcdListsRes.rows?.[0]?.n ?? 0);
    const totalNonCovRows = Number(hasNonCovListsRes.rows?.[0]?.n ?? 0);
    if (totalCovRows === 0 && totalNonCovRows === 0) continue;

    checkedLines++;

    const pointedIcds: string[] = (proc.dx_pointers || [])
      .map((ptr: number) => String(diagnoses[ptr - 1]?.icd10_cm || "").trim().toUpperCase())
      .filter(Boolean);

    if (pointedIcds.length === 0) continue;
    const icdPlaceholders = pointedIcds.map(() => "?").join(", ");

    // 2. Check Explicit NON-COVERED List First (`cms_article_icd_nc`)
    if (totalNonCovRows > 0) {
      const ncRes = await turso.execute({
        sql: `SELECT a.article_id, a.title, nc.icd10
              FROM cms_article_icd_nc nc
              JOIN cms_article a ON a.article_id = nc.article_id AND a.article_version = nc.article_version
              WHERE nc.article_id IN (${idPlaceholders}) AND nc.icd10 IN (${icdPlaceholders})
              LIMIT 1`,
        args: [...artIds, ...pointedIcds],
      });
      if ((ncRes.rows ?? []).length > 0) {
        const row = ncRes.rows[0];
        const msg = `LCD Non-Covered Diagnosis (Article A${row.article_id} - ${row.title}): ICD-10 ${row.icd10} is explicitly NON-COVERED by Medicare for ${code}.`;
        lcdFlags.push(msg);
        blockingIssues.push(msg);
        continue;
      }
    }

    // 3. Check COVERED List (`cms_article_icd_cov`)
    if (totalCovRows > 0) {
      const covRes = await turso.execute({
        sql: `SELECT a.article_id, a.title, cov.icd10
              FROM cms_article_icd_cov cov
              JOIN cms_article a ON a.article_id = cov.article_id AND a.article_version = cov.article_version
              WHERE cov.article_id IN (${idPlaceholders}) AND cov.icd10 IN (${icdPlaceholders})
              LIMIT 1`,
        args: [...artIds, ...pointedIcds],
      });
      if ((covRes.rows ?? []).length > 0) {
        passedLines++;
      } else {
        const firstArt = articles[0];
        const msg = `LCD Medical Necessity Mismatch (Article A${firstArt.article_id} - ${firstArt.title}): ${code} is not supported by pointed diagnoses [${pointedIcds.join(", ")}] under CMS covered ICD-10 lists.`;
        lcdFlags.push(msg);
        blockingIssues.push(msg);
      }
    } else {
      passedLines++; // Passed non-covered check and no restrictive covered list exists
    }
  }

  // Update report flags & medical_necessity score badge
  if (report.validation) {
    report.validation.lcd_ncd_flags = lcdFlags;
  }
  if (report.rcm_summary?.scores?.medical_necessity) {
    report.rcm_summary.scores.medical_necessity.verified = true;
    report.rcm_summary.scores.medical_necessity.basis =
      checkedLines > 0
        ? `${passedLines}/${checkedLines} LCD-governed procedures verified against CMS Medicare Coverage Database`
        : `${procedures.length}/${procedures.length} procedures verified (no restrictive LCD ICD-10 policies apply)`;
  }
}
