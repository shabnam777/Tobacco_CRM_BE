const express = require("express");
const router = express.Router();
const { query, transaction } = require("../db/pool");
const { authOptional } = require("../middleware/auth");
const {
  tripleDiscoverImporters,
  tripleValidateImporter,
} = require("../ai/tripleAI");

// ─── POST /discovery/search ───────────────────────────────────
router.post("/search", authOptional, async (req, res) => {
  const {
    groqKey,
    cfToken,
    cfAccountId,
    llamaKey,
    count = 10,
    runAnalysis = true,
  } = req.body;

  try {
    // Step 1: Discover from all 3 AIs
    const discovered = await tripleDiscoverImporters({
      groqKey,
      cfToken,
      cfAccountId,
      llamaKey,
      count,
    });
    if (!discovered?.length)
      return res.json({
        found: 0,
        added: 0,
        skipped: 0,
        message: "No importers discovered",
      });

    // Step 2: Get ALL existing emails (leads + queue combined)
    const [leadsEmails, queueEmails] = await Promise.all([
      query("SELECT email FROM leads"),
      query("SELECT email FROM discovery_entries"),
    ]);
    const existing = new Set([
      ...leadsEmails.rows.map((r) => r.email.toLowerCase()),
      ...queueEmails.rows.map((r) => r.email.toLowerCase()),
    ]);

    // Step 3: Filter duplicates
    const fresh = discovered.filter((imp) => {
      const e = (imp.email || "").toLowerCase().trim();
      return e && !existing.has(e);
    });

    if (!fresh.length)
      return res.json({
        found: discovered.length,
        added: 0,
        skipped: discovered.length,
        message: "All importers already in your database",
      });

    // Step 4: Insert new entries
    const saved = [];
    for (const imp of fresh) {
      const email = imp.email.toLowerCase().trim();
      try {
        const { rows } = await query(
          `INSERT INTO discovery_entries
            (company_name,contact_person,email,phone,whatsapp,country,city,
             website,trade_type,tags,products,notes,annual_turnover,employee_count,source)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           ON CONFLICT (email) DO NOTHING RETURNING *`,
          [
            imp.company_name,
            imp.contact_person || null,
            email,
            imp.phone || null,
            imp.whatsapp || null,
            imp.country || "UAE",
            imp.city || null,
            imp.website || null,
            imp.trade_type || null,
            imp.tags || [],
            imp.products || [],
            imp.notes || null,
            imp.annual_turnover || null,
            imp.employee_count || null,
            imp._source || "triple_ai",
          ],
        );
        if (rows.length) {
          saved.push(rows[0]);
          existing.add(email);
        }
      } catch (e) {
        if (!e.message.includes("unique")) console.error("[Insert]", e.message);
      }
    }

    // Step 5: Triple AI validation (parallel batches of 3)
    let analyzed = 0;
    if (runAnalysis && saved.length) {
      const keys = { groqKey, cfToken, cfAccountId, llamaKey };
      for (let i = 0; i < saved.length; i += 3) {
        const batch = saved.slice(i, i + 3);
        await Promise.all(
          batch.map(async (entry) => {
            try {
              const a = await tripleValidateImporter(
                {
                  company_name: entry.company_name,
                  email: entry.email,
                  city: entry.city,
                  trade_type: entry.trade_type,
                  notes: entry.notes,
                },
                keys,
              );
              await query(
                `UPDATE discovery_entries SET
                groq_score=$1, groq_analysis=$2, groq_recommendation=$3,
                cf_score=$4, cf_analysis=$5, cf_recommendation=$6,
                cf_legitimacy=$7, cf_outreach_potential=$8,
                llama_score=$9, llama_analysis=$10, llama_recommendation=$11,
                combined_score=$12, final_verdict=$13, verdict_confidence=$14,
                combined_insight=$15, suggested_action=$16,
                risk_level=$17, risk_flags=$18, analysis_done=TRUE
               WHERE id=$19`,
                [
                  a.groqScore,
                  a.groqAnalysis,
                  a.groqRecommendation,
                  a.cfScore,
                  a.cfAnalysis,
                  a.cfRecommendation,
                  a.cfLegitimacy || null,
                  a.cfOutreachPotential || null,
                  a.combinedScore,
                  a.finalVerdict,
                  a.verdictConfidence,
                  a.combinedInsight || null,
                  a.suggestedAction || null,
                  a.riskLevel,
                  a.riskFlags || [],
                  entry.id,
                ],
              );
              analyzed++;
            } catch (err) {
              console.error("[Validate]", entry.email, err.message);
            }
          }),
        );
      }
    }

    res.json({
      found: discovered.length,
      added: saved.length,
      skipped: discovered.length - saved.length,
      analyzed,
      message: `${saved.length} new importers added, ${analyzed} analyzed by triple AI`,
    });
  } catch (err) {
    console.error("[Discovery]", err.message);
    res.status(500).json({ detail: err.message });
  }
});
router.delete('/revoke', authOptional, async (req, res) => {
  try {
    const result = await query(
      `DELETE FROM discovery_entries 
       WHERE status = 'rejected'`
    );

    res.json({
      message: 'All revoked entries deleted successfully',
      deletedCount: result.rowCount
    });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err.message });
  }
});
// GET /discovery/queue
router.get("/queue", authOptional, async (req, res) => {
  const { rows } = await query(
    "SELECT * FROM discovery_entries WHERE status='pending' ORDER BY combined_score DESC, discovered_at DESC",
  );
  res.json(rows.map(fmt));
});

// GET /discovery/suggestions
router.get("/suggestions", authOptional, async (req, res) => {
  const { verdict, minScore } = req.query;
  let sql = "SELECT * FROM discovery_entries WHERE status='pending'";
  const vals = [];
  if (verdict) {
    sql += ` AND final_verdict=$${vals.length + 1}`;
    vals.push(verdict);
  }
  if (minScore) {
    sql += ` AND combined_score >= $${vals.length + 1}`;
    vals.push(parseInt(minScore));
  }
  sql += " ORDER BY combined_score DESC, discovered_at DESC";
  const { rows } = await query(sql, vals);
  res.json(rows.map(fmt));
});

// POST /discovery/approve/:id → add to leads All tab
router.post("/approve/:id", authOptional, async (req, res) => {
  const {
    rows: [entry],
  } = await query("SELECT * FROM discovery_entries WHERE id=$1", [
    req.params.id,
  ]);
  if (!entry) return res.status(404).json({ detail: "Entry not found" });

  const {
    rows: [lead],
  } = await query(
    `INSERT INTO leads
      (company_name,contact_person,email,phone,whatsapp,country,city,
       website,trade_type,tags,products,notes,annual_turnover,employee_count,source,status)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'New') RETURNING *`,
    [
      entry.company_name,
      entry.contact_person,
      entry.email,
      entry.phone,
      entry.whatsapp,
      entry.country || "UAE",
      entry.city,
      entry.website,
      entry.trade_type,
      entry.tags || [],
      entry.products || [],
      entry.notes,
      entry.annual_turnover,
      entry.employee_count,
      entry.source,
    ],
  );
  await query("UPDATE discovery_entries SET status='approved' WHERE id=$1", [
    entry.id,
  ]);
  res.json({ message: "Lead added to pipeline", lead });
});

// POST /discovery/revoke/:id
router.post("/revoke/:id", authOptional, async (req, res) => {
  console.log("Revoking entry", req.params.id);
  await query("UPDATE discovery_entries SET status='rejected' WHERE id=$1", [
    req.params.id,
  ]);
  res.json({ message: "Entry revoked" });
});

router.delete("/revoke/:id", authOptional, async (req, res) => {
  try {
    const result = await query(
      `DELETE FROM discovery_entries 
       WHERE id = $1 AND status = 'rejected'
       RETURNING id`,
      [req.params.id],
    );

    if (result.rowCount === 0) {
      return res.status(404).json({
        message: "Revoke entry not found or already removed",
      });
    }

    res.json({
      message: "Revoke entry deleted successfully",
      deletedId: result.rows[0].id,
    });
  } catch (err) {
    res.status(500).json({ message: "Server error", error: err.message });
  }
});

// POST /discovery/validate/:id — re-run triple AI
router.post("/validate/:id", authOptional, async (req, res) => {
  const {
    rows: [entry],
  } = await query("SELECT * FROM discovery_entries WHERE id=$1", [
    req.params.id,
  ]);
  if (!entry) return res.status(404).json({ detail: "Entry not found" });

  const { groqKey, cfToken, cfAccountId, llamaKey } = req.body;
  try {
    const a = await tripleValidateImporter(
      {
        company_name: entry.company_name,
        email: entry.email,
        city: entry.city,
        trade_type: entry.trade_type,
        notes: entry.notes,
      },
      { groqKey, cfToken, cfAccountId, llamaKey },
    );
    await query(
      `UPDATE discovery_entries SET
        groq_score=$1, groq_analysis=$2, groq_recommendation=$3,
        cf_score=$4, cf_analysis=$5, cf_recommendation=$6,
        cf_legitimacy=$7, cf_outreach_potential=$8,
        llama_score=$9, llama_analysis=$10, llama_recommendation=$11,
        combined_score=$12, final_verdict=$13, verdict_confidence=$14,
        combined_insight=$15, suggested_action=$16,
        risk_level=$17, risk_flags=$18, analysis_done=TRUE
       WHERE id=$19`,
      [
        a.groqScore,
        a.groqAnalysis,
        a.groqRecommendation,
        a.cfScore,
        a.cfAnalysis,
        a.cfRecommendation,
        a.cfLegitimacy || null,
        a.cfOutreachPotential || null,
        a.llamaScore,
        a.llamaAnalysis,
        a.llamaRecommendation,
        a.combinedScore,
        a.finalVerdict,
        a.verdictConfidence,
        a.combinedInsight || null,
        a.suggestedAction || null,
        a.riskLevel,
        a.riskFlags || [],
        entry.id,
      ],
    );
    const {
      rows: [updated],
    } = await query("SELECT * FROM discovery_entries WHERE id=$1", [entry.id]);
    res.json(fmt(updated));
  } catch (err) {
    res.status(500).json({ detail: err.message });
  }
});

// POST /discovery/approve-all-proceed
router.post("/approve-all-proceed", authOptional, async (req, res) => {
  const { rows: entries } = await query(
    "SELECT * FROM discovery_entries WHERE status='pending' AND final_verdict='Proceed'",
  );
  let added = 0;
  for (const e of entries) {
    try {
      await query(
        `INSERT INTO leads
          (company_name,contact_person,email,phone,whatsapp,country,city,
           website,trade_type,tags,products,notes,source,status)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'New')
         ON CONFLICT DO NOTHING`,
        [
          e.company_name,
          e.contact_person,
          e.email,
          e.phone,
          e.whatsapp,
          e.country || "UAE",
          e.city,
          e.website,
          e.trade_type,
          e.tags || [],
          e.products || [],
          e.notes,
          e.source,
        ],
      );
      await query(
        "UPDATE discovery_entries SET status='approved' WHERE id=$1",
        [e.id],
      );
      added++;
    } catch (_) {}
  }
  res.json({ added, message: `${added} leads added to pipeline` });
});

// ─── Formatter ────────────────────────────────────────────────
function fmt(e) {
  return {
    id: e.id,
    companyName: e.company_name,
    company_name: e.company_name,
    contactPerson: e.contact_person,
    contact_person: e.contact_person,
    email: e.email,
    phone: e.phone,
    whatsapp: e.whatsapp,
    country: e.country,
    city: e.city,
    website: e.website,
    tradeType: e.trade_type,
    trade_type: e.trade_type,
    tags: e.tags || [],
    products: e.products || [],
    notes: e.notes,
    annualTurnover: e.annual_turnover,
    annual_turnover: e.annual_turnover,
    employeeCount: e.employee_count,
    employee_count: e.employee_count,
    source: e.source,
    status: e.status,
    // Triple AI
    analysisDone: e.analysis_done,
    analysis_done: e.analysis_done,
    groqScore: e.groq_score || 0,
    groq_score: e.groq_score || 0,
    groqAnalysis: e.groq_analysis || "",
    groq_analysis: e.groq_analysis || "",
    groqRecommendation: e.groq_recommendation || "",
    groq_recommendation: e.groq_recommendation || "",
    cfScore: e.cf_score || 0,
    cf_score: e.cf_score || 0,
    cfAnalysis: e.cf_analysis || "",
    cf_analysis: e.cf_analysis || "",
    cfRecommendation: e.cf_recommendation || "",
    cf_recommendation: e.cf_recommendation || "",
    cfLegitimacy: e.cf_legitimacy || "",
    cf_legitimacy: e.cf_legitimacy || "",
    cfOutreachPotential: e.cf_outreach_potential || "",
    cf_outreach_potential: e.cf_outreach_potential || "",
    llamaScore: e.llama_score || 0,
    llama_score: e.llama_score || 0,
    llamaAnalysis: e.llama_analysis || "",
    llama_analysis: e.llama_analysis || "",
    llamaRecommendation: e.llama_recommendation || "",
    llama_recommendation: e.llama_recommendation || "",
    combinedScore: e.combined_score || 0,
    combined_score: e.combined_score || 0,
    finalVerdict: e.final_verdict || "Hold",
    final_verdict: e.final_verdict || "Hold",
    verdictConfidence: e.verdict_confidence || "Low",
    verdict_confidence: e.verdict_confidence || "Low",
    combinedInsight: e.combined_insight || "",
    combined_insight: e.combined_insight || "",
    suggestedAction: e.suggested_action || "",
    suggested_action: e.suggested_action || "",
    riskLevel: e.risk_level || "Medium",
    risk_level: e.risk_level || "Medium",
    riskFlags: e.risk_flags || [],
    risk_flags: e.risk_flags || [],
    createdAt: e.discovered_at,
    created_at: e.discovered_at,
  };
}

module.exports = router;
