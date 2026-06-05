const axios = require('axios');

// Meta Llama API - OpenAI-compatible endpoint
const LLAMA_BASE = 'https://api.llama.com/v1';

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

async function callLlama(messages, llamaKey = null, maxTokens = 1000) {
  const key = llamaKey || process.env.LLAMA_API_KEY;
  if (!key) throw new Error('Meta Llama API key not configured. Set LLAMA_API_KEY in .env or Settings.');

  const model = process.env.LLAMA_MODEL || 'Llama-3.3-70B-Instruct';

  const response = await axios.post(
    `${LLAMA_BASE}/chat/completions`,
    {
      model,
      messages,
      max_completion_tokens: maxTokens,
      temperature: 0.7,
    },
    {
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      timeout: 35000,
    }
  );

  return response.data?.choices?.[0]?.message?.content || '';
}

/**
 * Discover importers using Meta Llama
 */
async function discoverImportersLlama(count = 10, llamaKey = null) {
  const messages = [
    {
      role: 'system',
      content: `You are a UAE B2B trade expert. Respond ONLY with a valid JSON array. No markdown, no extra text. Array must have exactly ${count} objects.`,
    },
    {
      role: 'user',
      content: `Generate ${count} UAE tobacco/FMCG import company profiles for an Indian tobacco exporter.

Required fields for each:
{"company_name":"X Trading LLC","contact_person":"Name","email":"contact@domain.ae","phone":"+971-4-XXXXXXX","whatsapp":"+9714XXXXXXX","country":"UAE","city":"Dubai","website":"www.domain.ae","trade_type":"Wholesale Distributor","products":["Tobacco","Beedi"],"tags":["tobacco","wholesale"],"annual_turnover":"$2M-$5M","employee_count":"30-60","notes":"One sentence about company"}

Use variety of cities: Dubai, Sharjah, Abu Dhabi, Ajman, Ras Al Khaimah
OUTPUT ONLY THE JSON ARRAY [ ... ] NOTHING ELSE`,
    },
  ];

  try {
    const raw = await callLlama(messages, llamaKey, 4000);
    const parsed = extractJSON(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.map(normalizeImporter).filter(i => i.email);
    }
    console.warn('[Llama Discovery] Parsing failed:', raw.substring(0, 200));
    return [];
  } catch (err) {
    console.error('[Llama Discovery Error]', err.message);
    throw new Error(`Llama discovery failed: ${err.message}`);
  }
}

/**
 * Validate importer using Meta Llama
 */
async function validateImporterLlama(company, email, city, tradeType, llamaKey = null) {
  const messages = [
    {
      role: 'system',
      content: 'You are a B2B trade intelligence expert. Return ONLY valid JSON, no markdown, no extra text.',
    },
    {
      role: 'user',
      content: `Analyze this UAE importer for Indian tobacco exporter outreach:
Company: ${company}
Email: ${email}
City: ${city || 'UAE'}
Trade Type: ${tradeType || 'General Trading'}

Return ONLY this JSON:
{"score":75,"analysis":"2-3 sentence professional assessment","recommendation":"Proceed","legitimacy":"High","outreach_potential":"High","risk_flags":["flag1"]}

score=0-100, recommendation=Proceed/Hold/Revoke, legitimacy=High/Medium/Low/Suspicious, outreach_potential=High/Medium/Low`,
    },
  ];

  try {
    const raw = await callLlama(messages, llamaKey, 400);
    const parsed = extractJSON(raw);
    if (parsed && typeof parsed.score === 'number') {
      return {
        score: parsed.score,
        analysis: parsed.analysis || '',
        recommendation: parsed.recommendation || 'Hold',
        legitimacy: parsed.legitimacy || 'Medium',
        outreach_potential: parsed.outreach_potential || 'Medium',
        risk_flags: parsed.risk_flags || [],
        provider: 'llama',
      };
    }
    return llamaFallback(email);
  } catch (err) {
    console.error('[Llama Validate Error]', err.message);
    return llamaFallback(email);
  }
}

/**
 * Generate email using Meta Llama
 */
async function generateEmailLlama(companyName, contactPerson, templateType, senderName, llamaKey = null) {
  const messages = [
    {
      role: 'system',
      content: 'You are an expert B2B email writer for Indian tobacco exporters. Return ONLY valid JSON with subject and body. No markdown.',
    },
    {
      role: 'user',
      content: `Write a "${templateType}" email to ${companyName} (contact: ${contactPerson || 'Sir/Madam'}).
Products: Premium Indian Beedi, Natural Tobacco, Hookah Tobacco.
Sign off: ${senderName || 'Export Manager'}, Premium Tobacco Exports India.
Keep under 270 words.

Return ONLY: {"subject":"subject here","body":"full email body here"}`,
    },
  ];

  try {
    const raw = await callLlama(messages, llamaKey, 900);
    const parsed = extractJSON(raw);
    if (parsed && parsed.subject && parsed.body) {
      return { subject: parsed.subject, body: parsed.body, provider: 'llama' };
    }
    return {
      subject: `Partnership Inquiry — ${companyName}`,
      body: raw.replace(/["{}]/g, '').trim(),
      provider: 'llama_fallback',
    };
  } catch (err) {
    throw new Error(`Llama email generation failed: ${err.message}`);
  }
}

// ─── Helpers ──────────────────────────────────────────────────

function llamaFallback(email) {
  const isPersonal = /gmail|yahoo|hotmail|outlook/.test(email);
  return {
    score: isPersonal ? 20 : 62,
    analysis: isPersonal
      ? 'Personal email address — unsuitable for B2B outreach.'
      : 'Business domain — appears suitable for B2B contact.',
    recommendation: isPersonal ? 'Revoke' : 'Hold',
    legitimacy: isPersonal ? 'Suspicious' : 'Medium',
    outreach_potential: isPersonal ? 'Low' : 'Medium',
    risk_flags: isPersonal ? ['personal_email'] : [],
    provider: 'llama_fallback',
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
  discoverImportersLlama,
  validateImporterLlama,
  generateEmailLlama,
};
