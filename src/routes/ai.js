const express = require('express');
const router  = express.Router();
const { authOptional } = require('../middleware/auth');
const { generateEmailGroq, validateImporterGroq, generateFollowupsGroq } = require('../ai/groqService');
const { validateImporterCF } = require('../ai/cloudflareService');
const { generateEmailLlama, validateImporterLlama } = require('../ai/llamaService');

// POST /ai/generate-email
router.post('/generate-email', authOptional, async (req, res) => {
  const {
    company_name, companyName, contact_person, contactPerson,
    template_type = 'Cold Outreach', sender_name, senderName,
    sender_company, groq_key, llama_key, provider = 'groq',
  } = req.body;

  const company  = company_name || companyName || '';
  const contact  = contact_person || contactPerson || '';
  const sender   = sender_name || senderName || 'Export Manager';

  try {
    let result;
    if (provider === 'llama' && (llama_key || process.env.LLAMA_API_KEY)) {
      result = await generateEmailLlama(company, contact, template_type, sender, llama_key);
    } else {
      result = await generateEmailGroq(company, contact, template_type, sender, sender_company, groq_key);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ detail: err.message });
  }
});

// POST /ai/generate-followup
router.post('/generate-followup', authOptional, async (req, res) => {
  const { company_name, contact_person, days_since_contact = 5, groq_key } = req.body;
  try {
    const options = await generateFollowupsGroq(company_name || '', contact_person || '', days_since_contact, groq_key);
    res.json({ options });
  } catch (err) {
    res.status(500).json({ detail: err.message });
  }
});

// POST /ai/validate-email
router.post('/validate-email', authOptional, async (req, res) => {
  const { email, groq_key } = req.body;
  try {
    const result = await validateImporterGroq('', email, '', '', groq_key);
    res.json({ valid: result.score >= 50, score: result.score, analysis: result.analysis,
      recommendation: result.recommendation, mx_valid: result.score >= 50 });
  } catch (err) {
    res.status(500).json({ detail: err.message });
  }
});

// POST /ai/triple-validate
router.post('/triple-validate', authOptional, async (req, res) => {
  const { company_name, email, city, trade_type, groq_key, cf_token, cf_account_id, llama_key } = req.body;
  const [groq, cf, llama] = await Promise.allSettled([
    validateImporterGroq(company_name, email, city, trade_type, groq_key),
    validateImporterCF(company_name, email, city, trade_type, cf_token, cf_account_id),
    validateImporterLlama(company_name, email, city, trade_type, llama_key),
  ]);

  const g = groq.status === 'fulfilled' ? groq.value : { score: 0, analysis: groq.reason?.message, recommendation: 'Hold' };
  const c = cf.status   === 'fulfilled' ? cf.value   : { score: 0, analysis: cf.reason?.message,   recommendation: 'Hold' };
  const l = llama.status=== 'fulfilled' ? llama.value: { score: 0, analysis: llama.reason?.message, recommendation: 'Hold' };

  const scores   = [g.score, c.score, l.score].filter(s => s > 0);
  const combined = scores.length > 0 ? Math.round(scores.reduce((a,b) => a+b, 0)/scores.length) : 0;

  res.json({
    groq: g, cloudflare: c, llama: l,
    combined: {
      score: combined,
      verdict: combined >= 65 ? 'Proceed' : combined >= 45 ? 'Hold' : 'Revoke',
      confidence: combined >= 75 || combined <= 30 ? 'High' : 'Medium',
    },
  });
});

// POST /ai/analyze-reply
router.post('/analyze-reply', authOptional, (req, res) => {
  const text = (req.body.reply_text || '').toLowerCase();
  let intent = 'unknown', suggestedStatus = 'Replied';
  if (/interested|please send|want|yes|proceed|agree|positive/i.test(text))
    { intent = 'interested';       suggestedStatus = 'Interested'; }
  else if (/not interested|no thank|decline|pass/i.test(text))
    { intent = 'not_interested';   suggestedStatus = 'Closed'; }
  else if (/price|cost|rate|moq|minimum|how much/i.test(text))
    { intent = 'requesting_info';  suggestedStatus = 'Replied'; }
  else if (/auto.?reply|out of office|vacation/i.test(text))
    { intent = 'auto_reply'; }

  res.json({ intent, suggested_status: suggestedStatus,
    next_action: 'Review and respond within 24 hours.' });
});

module.exports = router;
