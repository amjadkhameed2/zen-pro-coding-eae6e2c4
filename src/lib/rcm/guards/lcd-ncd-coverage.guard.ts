// src/lib/rcm/guards/lcd-ncd-coverage.guard.ts

const ANY_EM_CODE_RE =
  /^99(2(0[2-5]|1[1-5]|2[1-3]|3[1-3]|4[2-5]|5[2-5]|8[1-5])|3(0[4-9]|10)|4\d{2})$/;

function normalizeIsoDate(raw: string): string {
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{8}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return s;
}

/** Expands ICD-10 codes into both dotted ("E11.9") and undotted ("E119") variants for CMS table matching. */
function expandIcdVariants(codes: string[]): string[] {
  const out = new Set<string>();
  for (const raw of codes) {
    const clean = raw.trim().toUpperCase();
    if (!clean) continue;
    out.add(clean);
    const noDot = clean.replace(/\./g, "");
    out.add(noDot);
    if (noDot.length > 3) {
      out.add(`${noDot.slice(0, 3)}.${noDot.slice(3)}`);
    }
  }
  return [...out];
}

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
  payer?: string | null,
  dosIso?: string | null,
) {
  const resolvedPayer = payer ?? report?.insurance?.payer ?? report?.rcm_summary?.payer ?? "";

  // Apply Medicare LCD/NCD & CMS coverage articles ONLY when payer is Medicare
  if (!/medicare/i.test(String(resolvedPayer))) {
    if (report.rcm_summary?.scores?.medical_necessity) {
      report.rcm_summary.scores.medical_necessity.verified = false;
      report.rcm_summary.scores.medical_necessity.basis = resolvedPayer
        ? `Non-Medicare payer (${resolvedPayer}) — payer-specific coverage policy not verified (Medicare LCD/NCD skipped)`
        : "Unknown payer — payer-specific coverage policy not verified";
    }
    return;
  }

  if (!turso?.execute) {
    if (report.rcm_summary?.scores?.medical_necessity) {
      report.rcm_summary.scores.medical_necessity.verified = false;
      report.rcm_summary.scores.medical_necessity.basis =
        "Medicare LCD/NCD database unavailable — medical necessity not verified";
    }
    return;
  }

  // Verify cms_article table exists and has data
  try {
    const metaCheck = await turso.execute(`SELECT COUNT(*) AS n FROM cms_article`);
    if (Number(metaCheck.rows?.[0]?.n ?? 0) === 0) {
      if (report.rcm_summary?.scores?.medical_necessity) {
        report.rcm_summary.scores.medical_necessity.verified = false;
        report.rcm_summary.scores.medical_necessity.basis =
          "CMS LCD/NCD article table is empty — medical necessity not verified";
      }
      return;
    }
  } catch {
    if (report.rcm_summary?.scores?.medical_necessity) {
      report.rcm_summary.scores.medical_necessity.verified = false;
      report.rcm_summary.scores.medical_necessity.basis =
        "CMS LCD/NCD article table unavailable — medical necessity not verified";
    }
    return; // Table not loaded yet
  }

  const dosNormalized = normalizeIsoDate(
    dosIso ||
      (Array.isArray(report?.dos_covered) ? String(report.dos_covered[0] || "") : "") ||
      new Date().toISOString().slice(0, 10),
  );

  let checkedLines = 0;
  let passedLines = 0;
  let uncheckedCodes = 0;
  const lcdFlags: string[] = [];
  const policyReferences: string[] = [];

  for (const proc of procedures) {
    const code = String(proc.cpt || proc.hcpcs || "")
      .trim()
      .toUpperCase();
    // Skip E/M visits as LCD articles govern diagnostic/therapeutic procedures, labs, imaging & drugs
    if (!code || ANY_EM_CODE_RE.test(code)) continue;

    // 1. Find all active CMS Articles governing this CPT/HCPCS on DOS (filtered by State/MAC if available)
    const cleanState = String(stateAbbrev || "")
      .trim()
      .toUpperCase();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let articles: any[] = [];

    if (cleanState.length === 2) {
      try {
        const stateArtRes = await turso.execute({
          sql: `SELECT DISTINCT a.article_id, a.article_version, a.title
                FROM cms_article a
                JOIN cms_article_hcpc h ON h.article_id = a.article_id AND h.article_version = a.article_version
                JOIN cms_article_contractor ac ON ac.article_id = a.article_id AND ac.article_version = a.article_version
                JOIN cms_contractor_state cs ON cs.contractor_id = ac.contractor_id
                JOIN cms_state s ON s.state_id = cs.state_id
                WHERE h.code = ?
                  AND s.abbrev = ?
                  AND a.status = 'A'
                  AND (a.end_date IS NULL OR a.end_date = '' OR a.end_date >= ?)
                  AND (a.retire_date IS NULL OR a.retire_date = '' OR a.retire_date >= ?)`,
          args: [code, cleanState, dosNormalized, dosNormalized],
        });
        articles = stateArtRes.rows ?? [];
      } catch {
        articles = [];
      }
    }

    // Fallback to all active CMS articles for this code if state lookup returned none
    if (articles.length === 0) {
      const globalArtRes = await turso.execute({
        sql: `SELECT DISTINCT a.article_id, a.article_version, a.title
              FROM cms_article a
              JOIN cms_article_hcpc h ON h.article_id = a.article_id AND h.article_version = a.article_version
              WHERE h.code = ?
                AND a.status = 'A'
                AND (a.end_date IS NULL OR a.end_date = '' OR a.end_date >= ?)
                AND (a.retire_date IS NULL OR a.retire_date = '' OR a.retire_date >= ?)`,
        args: [code, dosNormalized, dosNormalized],
      });
      articles = globalArtRes.rows ?? [];
    }

    if (articles.length === 0) {
      uncheckedCodes++;
      continue;
    }

    // Pin exact (article_id, article_version) pairs so older versions never pollute results
    const pairClauses = articles.map(() => `(article_id = ? AND article_version = ?)`).join(" OR ");
    const pairArgs = articles.flatMap((r) => [Number(r.article_id), Number(r.article_version)]);

    const hasIcdListsRes = await turso.execute({
      sql: `SELECT COUNT(*) AS n FROM cms_article_icd_cov WHERE ${pairClauses}`,
      args: pairArgs,
    });
    const hasNonCovListsRes = await turso.execute({
      sql: `SELECT COUNT(*) AS n FROM cms_article_icd_nc WHERE ${pairClauses}`,
      args: pairArgs,
    });

    const totalCovRows = Number(hasIcdListsRes.rows?.[0]?.n ?? 0);
    const totalNonCovRows = Number(hasNonCovListsRes.rows?.[0]?.n ?? 0);
    if (totalCovRows === 0 && totalNonCovRows === 0) {
      uncheckedCodes++;
      continue;
    }

    checkedLines++;
    for (const article of articles) {
      policyReferences.push(
        `${code}: LCD A${article.article_id} v${article.article_version} — ${article.title}`,
      );
    }

    const pointedIcds: string[] = (proc.dx_pointers || [])
      .map((ptr: number) =>
        String(diagnoses[ptr - 1]?.icd10_cm || "")
          .trim()
          .toUpperCase(),
      )
      .filter(Boolean);

    if (pointedIcds.length === 0) {
      const message = `LCD coverage for ${code} cannot be validated because the procedure has no valid diagnosis pointers.`;
      lcdFlags.push(message);
      blockingIssues.push(message);
      continue;
    }

    const icdVariants = expandIcdVariants(pointedIcds);
    const icdPlaceholders = icdVariants.map(() => "?").join(", ");
    const joinedPairClauses = articles
      .map(() => `(nc_or_cov.article_id = ? AND nc_or_cov.article_version = ?)`)
      .join(" OR ");

    // 2. Check Explicit NON-COVERED List First (`cms_article_icd_nc`)
    if (totalNonCovRows > 0) {
      const ncRes = await turso.execute({
        sql: `SELECT a.article_id, a.title, nc_or_cov.icd10
              FROM cms_article_icd_nc nc_or_cov
              JOIN cms_article a ON a.article_id = nc_or_cov.article_id AND a.article_version = nc_or_cov.article_version
              WHERE (${joinedPairClauses}) AND nc_or_cov.icd10 IN (${icdPlaceholders})
              LIMIT 1`,
        args: [...pairArgs, ...icdVariants],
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
        sql: `SELECT a.article_id, a.title, nc_or_cov.icd10
              FROM cms_article_icd_cov nc_or_cov
              JOIN cms_article a ON a.article_id = nc_or_cov.article_id AND a.article_version = nc_or_cov.article_version
              WHERE (${joinedPairClauses}) AND nc_or_cov.icd10 IN (${icdPlaceholders})
              LIMIT 1`,
        args: [...pairArgs, ...icdVariants],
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
  const isMa = /advantage|part\s*c|replacement|\bma\b|\bhmo\b/i.test(String(resolvedPayer));
  if (!report.validation || typeof report.validation !== "object") report.validation = {};
  report.validation.lcd_ncd_flags = lcdFlags;
  report.validation.lcd_ncd_references = policyReferences;
  if (report.rcm_summary?.scores?.medical_necessity) {
    report.rcm_summary.scores.medical_necessity.verified =
      checkedLines > 0 && passedLines === checkedLines && uncheckedCodes === 0 && !isMa;
    if (checkedLines > 0) {
      report.rcm_summary.scores.medical_necessity.score = Math.round(
        (passedLines / checkedLines) * 100,
      );
    }
    report.rcm_summary.scores.medical_necessity.basis =
      checkedLines > 0
        ? `${passedLines}/${checkedLines} LCD-governed procedures verified against CMS Medicare Coverage Database${isMa ? " (Medicare Advantage plan-specific policy not verified)" : ""}`
        : isMa
          ? "Medicare Advantage plan-specific coverage policy not verified (no Original Medicare restrictive LCD applied)"
          : `${procedures.length} procedure(s) had no applicable verified LCD policy; coverage remains unverified`;
  }
}
