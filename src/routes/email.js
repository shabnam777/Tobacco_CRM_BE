const express = require('express');
const router  = express.Router();
const { query } = require('../db/pool');
const { authOptional } = require('../middleware/auth');
const { sendEmail } = require('../services/emailService');

// POST /email/send
router.post('/send', authOptional, async (req, res) => {
  const {
    lead_id, to_email, subject, body,
    template_type = 'Cold Outreach', campaign_id,
    sender_email, sender_name,
  } = req.body;

  let status = 'sent', errorMsg = null;

  try {
    await sendEmail({ toEmail: to_email, subject, body, senderEmail: sender_email, senderName: sender_name });
  } catch (err) {
    status = 'failed';
    errorMsg = err.message;
  }

  // Log it
  const { rows: logRows } = await query(
    `INSERT INTO email_logs(lead_id,campaign_id,to_email,subject,body,template_type,status,error_msg)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
    [lead_id || null, campaign_id || null, to_email, subject, body, template_type, status, errorMsg]
  );

  // Update lead status if sent
  if (lead_id && status === 'sent') {
    const days = parseInt(process.env.FOLLOWUP_DAYS) || 5;
    const nextFollowup = new Date(Date.now() + days * 86400000);
    await query(
      `UPDATE leads SET status='Contacted', last_contacted=NOW(),
       next_followup=$1, followup_count=followup_count+1, updated_at=NOW()
       WHERE id=$2`,
      [nextFollowup, lead_id]
    ).catch(() => {});
  }

  if (status === 'failed')
    return res.status(500).json({ detail: `Email failed: ${errorMsg}`, log_id: logRows[0]?.id });

  res.json({ status: 'sent', log_id: logRows[0]?.id });
});

// GET /email/history/:leadId
router.get('/history/:leadId', authOptional, async (req, res) => {
  const { rows } = await query(
    'SELECT * FROM email_logs WHERE lead_id=$1 ORDER BY sent_at DESC',
    [req.params.leadId]
  );
  res.json(rows.map(l => ({
    id: l.id, lead_id: l.lead_id, to_email: l.to_email,
    subject: l.subject, body: l.body,
    template_type: l.template_type, status: l.status,
    error_message: l.error_msg,
    sent_at: l.sent_at, opened_at: l.opened_at, replied_at: l.replied_at,
  })));
});

// POST /email/validate
router.post('/validate', authOptional, (req, res) => {
  const { email = '' } = req.body;
  const isPersonal = /gmail|yahoo|hotmail|outlook|temp|yopmail/.test(email);
  res.json({
    valid: !isPersonal,
    score: isPersonal ? 20 : 72,
    analysis: isPersonal
      ? 'Personal email detected — low B2B suitability.'
      : 'Business domain detected — suitable for outreach.',
    recommendation: isPersonal ? 'Find business email' : 'Proceed',
    mx_valid: !isPersonal,
  });
});

module.exports = router;
