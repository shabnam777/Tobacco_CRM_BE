const axios = require('axios');

const CF_BASE = 'https://api.cloudflare.com/client/v4/accounts';

function extractJSON(raw) {
  if (!raw) return null;
  let text = raw.trim().replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  try { return JSON.parse(text); } catch (_) {}
  const arr = text.match(/\[[\s\S]*\]/);
  if (arr) try { return JSON.parse(arr[0]); } catch (_) {}
  const obj = text.match(/\{[\s\S]*\}/);
  if (obj) try { return JSON.parse(obj[0]); } catch (_) {}
  return null;
}

function getCFConfig(cfToken, cfAccountId) {
  const token = cfToken || process.env.CF_API_TOKEN;
  const accountId = cfAccountId || process.env.CF_ACCOUNT_ID;
  const model = process.env.CF_MODEL || '@cf/meta/llama-3.1-8b-instruct';
  if (!token || !accountId) {
    throw new Error('Cloudflare API token or Account ID not set. Configure in .env or Settings.');
  }
  return { token, accountId, model };
}

async function callCloudflare(prompt, systemPrompt, cfToken, cfAccountId, maxTokens = 600) {
  const { token, accountId, model } = getCFConfig(cfToken, cfAccountId);
  const url = `${CF_BASE}/${accountId}/ai/run/${model}`;

  const messages = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  messages.push({ role: 'user', content: prompt });

  const response = await axios.post(
    url,
    { messages, max_tokens: maxTokens, stream: false },
    {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      timeout: 30000,
    }
  );

  if (!response.data?.success) {
    throw new Error(`Cloudflare error: ${JSON.stringify(response.data?.errors)}`);
  }
  return response.data.result?.response || '';
}

/**
 * Discover importers using Cloudflare Workers AI
 */
async function discoverImportersCF(count = 10, cfToken = null, cfAccountId = null) {
  const system = `You are a UAE B2B trade database expert. Respond ONLY with a valid JSON array of ${count} company objects. No markdown, no explanation.`;

  const prompt = `List ${count} UAE tobacco/FMCG import companies for Indian tobacco exporter outreach.

Each object needs ALL fields:
{"company_name":"X Trading LLC","contact_person":"Name","email":"contact@domain.ae","phone":"+971-4-XXXXXXX","whatsapp":"+9714XXXXXXX","country":"UAE","city":"Dubai","website":"www.domain.ae","trade_type":"Wholesale Distributor","products":["Tobacco"],"tags":["tobacco"],"annual_turnover":"$1M-$3M","employee_count":"20-50","notes":"Brief description"}

OUTPUT ONLY JSON ARRAY [ ... ]`;

  try {
    const raw = await callCloudflare(prompt, system, cfToken, cfAccountId, 3500);
    const parsed = extractJSON(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map(normalizeImporter).filter(i => i.email);
    }
    console.warn('[CF Discovery] Parsing failed:', raw.substring(0, 200));
    return [];
  } catch (err) {
    console.error('[CF Discovery Error]', err.message);
    throw new Error(`Cloudflare discovery failed: ${err.message}`);
  }
}

/**
 * Validate single importer using Cloudflare AI
 */
async function validateImporterCF(company, email, city, tradeType, cfToken = null, cfAccountId = null) {
  const system = 'You are a UAE trade intelligence analyst. Return ONLY valid JSON, no markdown.';
  const prompt = `Analyze UAE importer for Indian tobacco exporter:
Company: ${company}, Email: ${email}, City: ${city || 'UAE'}, Trade: ${tradeType || 'General'}

Return ONLY: {"score":75,"analysis":"2 sentences","recommendation":"Proceed","legitimacy":"High","outreach_potential":"High","risk_flags":[]}
score=0-100, recommendation=Proceed/Hold/Revoke, legitimacy=High/Medium/Low/Suspicious`;

  try {
    const raw = await callCloudflare(prompt, system, cfToken, cfAccountId, 350);
    const parsed = extractJSON(raw);
    if (parsed && typeof parsed.score === 'number') {
      return {
        score: parsed.score,
        analysis: parsed.analysis || '',
        recommendation: parsed.recommendation || 'Hold',
        legitimacy: parsed.legitimacy || 'Medium',
        outreach_potential: parsed.outreach_potential || 'Medium',
        risk_flags: parsed.risk_flags || [],
        provider: 'cloudflare',
      };
    }
    return cfFallback(email);
  } catch (err) {
    console.error('[CF Validate Error]', err.message);
    return cfFallback(email);
  }
}

/**
 * Generate cross-validation insight from Cloudflare
 */
async function crossValidateCF(company, email, groqScore, groqAnalysis, llamaScore, llamaAnalysis, cfToken = null, cfAccountId = null) {
  const system = 'You are a senior trade intelligence analyst. Return ONLY valid JSON. Be decisive.';
  const prompt = `Cross-validate UAE importer using two AI assessments:
Company: ${company}, Email: ${email}

AI-1 (Groq) score: ${groqScore}/100
AI-1 analysis: ${groqAnalysis || 'Not available'}

AI-2 (Llama) score: ${llamaScore}/100
AI-2 analysis: ${llamaAnalysis || 'Not available'}

Give your independent verdict as the 3rd validator.

Return ONLY: {"cf_score":75,"combined_score":72,"final_verdict":"Proceed","verdict_confidence":"High","cf_analysis":"2 sentences","combined_insight":"2 sentences","suggested_action":"specific action","risk_level":"Low","agreement":"Agree"}
final_verdict=Proceed/Hold/Revoke, verdict_confidence=High/Medium/Low, risk_level=Low/Medium/High, agreement=Agree/Disagree/Partial`;

  try {
    const raw = await callCloudflare(prompt, system, cfToken, cfAccountId, 500);
    const parsed = extractJSON(raw);
    if (parsed && parsed.final_verdict) {
      return {
        cf_score: parsed.cf_score || 60,
        combined_score: parsed.combined_score || Math.round((groqScore + llamaScore + 60) / 3),
        final_verdict: parsed.final_verdict || 'Hold',
        verdict_confidence: parsed.verdict_confidence || 'Medium',
        cf_analysis: parsed.cf_analysis || '',
        combined_insight: parsed.combined_insight || '',
        suggested_action: parsed.suggested_action || '',
        risk_level: parsed.risk_level || 'Medium',
        agreement: parsed.agreement || 'Partial',
        provider: 'cloudflare_cross',
      };
    }
    const avg = Math.round((groqScore + llamaScore + 60) / 3);
    return defaultCrossValidation(avg);
  } catch (err) {
    console.error('[CF Cross-Validate Error]', err.message);
    const avg = Math.round((groqScore + llamaScore + 60) / 3);
    return defaultCrossValidation(avg);
  }
}

function cfFallback(email) {
  const isPersonal = /gmail|yahoo|hotmail|outlook/.test(email);
  return {
    score: isPersonal ? 20 : 60,
    analysis: isPersonal ? 'Personal email — low B2B suitability.' : 'Business domain detected.',
    recommendation: isPersonal ? 'Revoke' : 'Hold',
    legitimacy: isPersonal ? 'Suspicious' : 'Medium',
    outreach_potential: isPersonal ? 'Low' : 'Medium',
    risk_flags: isPersonal ? ['personal_email'] : [],
    provider: 'cloudflare_fallback',
  };
}

function defaultCrossValidation(avg) {
  return {
    cf_score: 60,
    combined_score: avg,
    final_verdict: avg >= 65 ? 'Proceed' : avg >= 45 ? 'Hold' : 'Revoke',
    verdict_confidence: 'Low',
    cf_analysis: 'Cloudflare cross-validation completed.',
    combined_insight: `Triple AI average score: ${avg}/100.`,
    suggested_action: 'Review manually before proceeding.',
    risk_level: avg >= 65 ? 'Low' : avg >= 45 ? 'Medium' : 'High',
    agreement: 'Partial',
    provider: 'cloudflare_fallback',
  };
}

function normalizeImporter(imp) {
  return {
    company_name: imp.company_name || imp.companyName || 'Unknown',
    contact_person: imp.contact_person || imp.contactPerson || '',
    email: (imp.email || '').toLowerCase().trim(),
    phone: imp.phone || '',
    whatsapp: imp.whatsapp || imp.phone || '',
    country: imp.country || 'UAE',
    city: imp.city || 'Dubai',
    website: imp.website || '',
    trade_type: imp.trade_type || imp.tradeType || 'General Trading',
    products: Array.isArray(imp.products) ? imp.products : [],
    tags: Array.isArray(imp.tags) ? imp.tags : [],
    annual_turnover: imp.annual_turnover || '',
    employee_count: imp.employee_count || '',
    notes: imp.notes || '',
  };
}

module.exports = {
  discoverImportersCF,
  validateImporterCF,
  crossValidateCF,
};
