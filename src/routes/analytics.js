const express = require('express');
const router  = express.Router();
const { query } = require('../db/pool');
const { authOptional } = require('../middleware/auth');

// GET /analytics/overview
router.get('/overview', authOptional, async (req, res) => {
  const [
    totalR, newR, contactedR, followupR, repliedR, interestedR, closedR,
    sentR, openedR, repliedEmailR,
  ] = await Promise.all([
    query('SELECT COUNT(*) FROM leads'),
    query("SELECT COUNT(*) FROM leads WHERE status='New'"),
    query("SELECT COUNT(*) FROM leads WHERE status='Contacted'"),
    query("SELECT COUNT(*) FROM leads WHERE status='Followup Due'"),
    query("SELECT COUNT(*) FROM leads WHERE status='Replied'"),
    query("SELECT COUNT(*) FROM leads WHERE status='Interested'"),
    query("SELECT COUNT(*) FROM leads WHERE status='Closed'"),
    query("SELECT COUNT(*) FROM email_logs WHERE status IN ('sent','delivered','opened','replied')"),
    query("SELECT COUNT(*) FROM email_logs WHERE status IN ('opened','replied')"),
    query("SELECT COUNT(*) FROM email_logs WHERE status='replied'"),
  ]);

  const total   = parseInt(totalR.rows[0].count);
  const sent    = parseInt(sentR.rows[0].count);
  const opened  = parseInt(openedR.rows[0].count);
  const replied = parseInt(repliedEmailR.rows[0].count);

  // Weekly activity (last 7 days)
  const weekly = [];
  for (let i = 6; i >= 0; i--) {
    const d     = new Date();
    d.setDate(d.getDate() - i);
    const start = new Date(d); start.setHours(0,0,0,0);
    const end   = new Date(d); end.setHours(23,59,59,999);

    const [eR, lR] = await Promise.all([
      query('SELECT COUNT(*) FROM email_logs WHERE sent_at BETWEEN $1 AND $2', [start, end]),
      query('SELECT COUNT(*) FROM leads WHERE created_at BETWEEN $1 AND $2', [start, end]),
    ]);
    weekly.push({
      date: start.toISOString().split('T')[0],
      emails_sent: parseInt(eR.rows[0].count),
      leads_added: parseInt(lR.rows[0].count),
    });
  }

  // Status distribution
  const statuses = ['New','Contacted','Followup Due','Replied','Interested','Closed'];
  const distribution = await Promise.all(
    statuses.map(async (s) => {
      const r = await query('SELECT COUNT(*) FROM leads WHERE status=$1', [s]);
      const c = parseInt(r.rows[0].count);
      return { status: s, count: c, percentage: total > 0 ? Math.round(c/total*100) : 0 };
    })
  );

  res.json({
    total_leads: total,
    new_leads: parseInt(newR.rows[0].count),
    contacted_leads: parseInt(contactedR.rows[0].count),
    followup_due: parseInt(followupR.rows[0].count),
    replied_leads: parseInt(repliedR.rows[0].count),
    interested_leads: parseInt(interestedR.rows[0].count),
    closed_deals: parseInt(closedR.rows[0].count),
    emails_sent: sent, emails_opened: opened, emails_replied: replied,
    open_rate:  sent > 0 ? +(opened/sent*100).toFixed(1)  : 0,
    reply_rate: sent > 0 ? +(replied/sent*100).toFixed(1) : 0,
    weekly_activity: weekly,
    status_distribution: distribution,
  });
});

// GET /campaigns
router.get('/campaigns', authOptional, async (req, res) => {
  const { rows } = await query('SELECT * FROM campaigns ORDER BY created_at DESC');
  res.json(rows.map(c => ({
    id: c.id, name: c.name, type: c.type, status: c.status,
    total_emails: c.total_emails, sent_emails: c.sent_emails,
    failed_emails: c.failed_emails, opened_emails: c.opened_emails,
    replied_emails: c.replied_emails, subject: c.subject,
    template_type: c.template_type, lead_ids: c.lead_ids || [],
    created_at: c.created_at, scheduled_at: c.scheduled_at, completed_at: c.completed_at,
  })));
});

// POST /campaigns
router.post('/campaigns', authOptional, async (req, res) => {
  const { name, type = 'Bulk Outreach', subject, template_type, lead_ids = [] } = req.body;
  const { rows } = await query(
    'INSERT INTO campaigns(name,type,subject,template_type,lead_ids) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [name, type, subject || null, template_type || null, lead_ids]
  );
  res.status(201).json(rows[0]);
});

// GET /campaigns/:id/logs
router.get('/campaigns/:id/logs', authOptional, async (req, res) => {
  const { rows } = await query(
    'SELECT * FROM email_logs WHERE campaign_id=$1 ORDER BY sent_at DESC',
    [req.params.id]
  );
  res.json(rows);
});

// GET /notifications
router.get('/notifications', authOptional, async (req, res) => {
  const { rows } = await query('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 50');
  res.json(rows.map(n => ({
    id: n.id, title: n.title, message: n.message,
    type: n.type, is_read: n.is_read, created_at: n.created_at,
  })));
});

// PATCH /notifications/:id/read
router.patch('/notifications/:id/read', authOptional, async (req, res) => {
  await query('UPDATE notifications SET is_read=TRUE WHERE id=$1', [req.params.id]);
  res.json({ status: 'ok' });
});

module.exports = router;
