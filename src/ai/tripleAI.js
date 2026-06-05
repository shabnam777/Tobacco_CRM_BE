const { discoverImportersGroq, validateImporterGroq } = require('./groqService');
const { discoverImportersCF, validateImporterCF, crossValidateCF } = require('./cloudflareService');
const { discoverImportersLlama, validateImporterLlama } = require('./llamaService');

/**
 * MAIN DISCOVERY FUNCTION
 * Calls all 3 AIs in parallel, merges results, deduplicates, returns unique importers
 */
async function tripleDiscoverImporters({ groqKey, cfToken, cfAccountId, llamaKey, count = 10 }) {
  console.log('[Triple Discovery] Starting with all 3 AIs...');

  const promises = [];
  const sources = [];

  // Groq
  if (groqKey || process.env.GROQ_API_KEY) {
    promises.push(discoverImportersGroq(count, groqKey).catch(err => {
      console.error('[Groq Discovery Failed]', err.message);
      return [];
    }));
    sources.push('groq');
  }

  // Cloudflare
  if ((cfToken || process.env.CF_API_TOKEN) && (cfAccountId || process.env.CF_ACCOUNT_ID)) {
    promises.push(discoverImportersCF(count, cfToken, cfAccountId).catch(err => {
      console.error('[CF Discovery Failed]', err.message);
      return [];
    }));
    sources.push('cloudflare');
  }

  // Llama
  if (llamaKey || process.env.LLAMA_API_KEY) {
    promises.push(discoverImportersLlama(count, llamaKey).catch(err => {
      console.error('[Llama Discovery Failed]', err.message);
      return [];
    }));
    sources.push('llama');
  }

  if (promises.length === 0) {
    throw new Error('No AI APIs configured. Set at least one of: GROQ_API_KEY, CF_API_TOKEN+CF_ACCOUNT_ID, LLAMA_API_KEY');
  }

  const results = await Promise.all(promises);

  // Merge and deduplicate by email
  const seen = new Set();
  const merged = [];

  results.forEach((list, idx) => {
    const source = sources[idx];
    list.forEach(imp => {
      const email = (imp.email || '').toLowerCase().trim();
      if (!email || seen.has(email)) return;
      seen.add(email);
      merged.push({ ...imp, _source: source });
    });
  });

  console.log(`[Triple Discovery] Merged ${merged.length} unique importers from ${sources.join(', ')}`);
  return merged;
}

/**
 * TRIPLE VALIDATION - Run all 3 AIs on a single importer
 * Returns comprehensive dual/triple analysis
 */
async function tripleValidateImporter(entry, keys = {}) {
  const { groqKey, cfToken, cfAccountId, llamaKey } = keys;
  const { company_name: company, email, city, trade_type: tradeType, notes } = entry;

  console.log(`[Triple Validate] Analyzing: ${company} (${email})`);

  // Run Groq + Llama in parallel (independent analysis)
  const [groqResult, llamaResult] = await Promise.all([
    (groqKey || process.env.GROQ_API_KEY)
      ? validateImporterGroq(company, email, city, tradeType, groqKey).catch(() => fallbackValidation(email, 'groq'))
      : Promise.resolve(fallbackValidation(email, 'groq')),

    (llamaKey || process.env.LLAMA_API_KEY)
      ? validateImporterLlama(company, email, city, tradeType, llamaKey).catch(() => fallbackValidation(email, 'llama'))
      : Promise.resolve(fallbackValidation(email, 'llama')),
  ]);

  // Cloudflare cross-validates using Groq + Llama results
  let cfResult;
  const hasCF = (cfToken || process.env.CF_API_TOKEN) && (cfAccountId || process.env.CF_ACCOUNT_ID);
  if (hasCF) {
    cfResult = await crossValidateCF(
      company, email,
      groqResult.score, groqResult.analysis,
      llamaResult.score, llamaResult.analysis,
      cfToken, cfAccountId
    ).catch(() => defaultCrossValidation(groqResult.score, llamaResult.score));
  } else {
    cfResult = defaultCrossValidation(groqResult.score, llamaResult.score);
  }

  // Final combined score = weighted average (CF has context of both)
  const combinedScore = cfResult.combined_score ||
    Math.round((groqResult.score * 0.35) + (llamaResult.score * 0.35) + (cfResult.cf_score * 0.30));

  const finalVerdict = cfResult.final_verdict || scoreToVerdict(combinedScore);
  const riskLevel = cfResult.risk_level || (combinedScore >= 65 ? 'Low' : combinedScore >= 45 ? 'Medium' : 'High');

  const allRiskFlags = [
    ...(groqResult.risk_flags || []),
    ...(llamaResult.risk_flags || []),
    ...(cfResult.risk_flags || []),
  ];
  const uniqueFlags = [...new Set(allRiskFlags)];

  return {
    // Groq
    groqScore: groqResult.score,
    groqAnalysis: groqResult.analysis,
    groqRecommendation: groqResult.recommendation,

    // Cloudflare
    cfScore: cfResult.cf_score,
    cfAnalysis: cfResult.cf_analysis,
    cfRecommendation: cfResult.final_verdict,
    cfLegitimacy: cfResult.legitimacy || groqResult.legitimacy,
    cfOutreachPotential: cfResult.outreach_potential || groqResult.outreach_potential,

    // Llama
    llamaScore: llamaResult.score,
    llamaAnalysis: llamaResult.analysis,
    llamaRecommendation: llamaResult.recommendation,

    // Combined
    combinedScore,
    finalVerdict,
    verdictConfidence: cfResult.verdict_confidence || scoreToConfidence(combinedScore),
    combinedInsight: cfResult.combined_insight || `Triple AI analysis: ${combinedScore}/100 combined score.`,
    suggestedAction: cfResult.suggested_action || defaultAction(finalVerdict),
    riskLevel,
    riskFlags: uniqueFlags,
    analysisDone: true,
  };
}

// ─── Helpers ──────────────────────────────────────────────────

function scoreToVerdict(score) {
  if (score >= 65) return 'Proceed';
  if (score >= 45) return 'Hold';
  return 'Revoke';
}

function scoreToConfidence(score) {
  if (score >= 75 || score <= 30) return 'High';
  if (score >= 60 || score <= 40) return 'Medium';
  return 'Low';
}

function defaultAction(verdict) {
  const actions = {
    Proceed: 'Send Cold Outreach email immediately. High-value prospect.',
    Hold: 'Verify company details online before outreach. Check website/LinkedIn.',
    Revoke: 'Remove from pipeline. Low conversion probability.',
  };
  return actions[verdict] || 'Review manually.';
}

function fallbackValidation(email, provider) {
  const isPersonal = /gmail|yahoo|hotmail|outlook/.test(email || '');
  return {
    score: isPersonal ? 20 : 60,
    analysis: isPersonal ? 'Personal email — not suitable for B2B outreach.' : 'Business domain — suitable for outreach.',
    recommendation: isPersonal ? 'Revoke' : 'Hold',
    legitimacy: isPersonal ? 'Suspicious' : 'Medium',
    outreach_potential: isPersonal ? 'Low' : 'Medium',
    risk_flags: isPersonal ? ['personal_email'] : [],
    provider: `${provider}_fallback`,
  };
}

function defaultCrossValidation(groqScore, llamaScore) {
  const avg = Math.round((groqScore + llamaScore) / 2);
  return {
    cf_score: avg,
    combined_score: avg,
    final_verdict: scoreToVerdict(avg),
    verdict_confidence: 'Low',
    cf_analysis: 'Cloudflare not configured — combined Groq + Llama scores.',
    combined_insight: `Dual AI average: ${avg}/100.`,
    suggested_action: defaultAction(scoreToVerdict(avg)),
    risk_level: avg >= 65 ? 'Low' : avg >= 45 ? 'Medium' : 'High',
    risk_flags: [],
  };
}

module.exports = { tripleDiscoverImporters, tripleValidateImporter };
