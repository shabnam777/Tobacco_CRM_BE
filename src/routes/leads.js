const express = require('express');
const router  = express.Router();
const { query } = require('../db/pool');
const { authOptional } = require('../middleware/auth');

// ─── GET /leads ───────────────────────────────────────────────
router.get('/', authOptional, async (req, res) => {
  const { status, search, country } = req.query;
  let sql    = 'SELECT * FROM leads WHERE 1=1';
  const vals = [];
  let i = 1;

  if (status)  { sql += ` AND status=$${i++}`;  vals.push(status); }
  if (country) { sql += ` AND country=$${i++}`; vals.push(country); }
  if (search) {
    sql += ` AND (company_name ILIKE $${i} OR email ILIKE $${i} OR contact_person ILIKE $${i} OR city ILIKE $${i})`;
    vals.push(`%${search}%`); i++;
  }
  sql += ' ORDER BY created_at DESC LIMIT 500';

  const { rows } = await query(sql, vals);
  res.json(rows.map(fmt));
});

// ─── GET /leads/:id ───────────────────────────────────────────
router.get('/:id', authOptional, async (req, res) => {
  const { rows } = await query('SELECT * FROM leads WHERE id=$1', [req.params.id]);
  if (!rows.length) return res.status(404).json({ detail: 'Lead not found' });
  res.json(fmt(rows[0]));
});

// ─── POST /leads ──────────────────────────────────────────────
router.post('/', authOptional, async (req, res) => {
  const d = sanitize(req.body);
  const { rows } = await query(
    `INSERT INTO leads
      (company_name,contact_person,email,phone,whatsapp,country,city,address,
       website,trade_type,annual_turnover,employee_count,license_no,
       tags,products,status,notes,source)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING *`,
    [d.company_name,d.contact_person,d.email,d.phone,d.whatsapp,
     d.country,d.city,d.address,d.website,d.trade_type,
     d.annual_turnover,d.employee_count,d.license_no,
     d.tags,d.products,d.status,d.notes,d.source]
  );
  res.status(201).json(fmt(rows[0]));
});

// ─── PUT /leads/:id ───────────────────────────────────────────
router.put('/:id', authOptional, async (req, res) => {
  const d = sanitize(req.body);
  const { rows } = await query(
    `UPDATE leads SET
      company_name=$1,contact_person=$2,email=$3,phone=$4,whatsapp=$5,
      country=$6,city=$7,address=$8,website=$9,trade_type=$10,
      annual_turnover=$11,employee_count=$12,license_no=$13,
      tags=$14,products=$15,status=$16,notes=$17,updated_at=NOW()
     WHERE id=$18 RETURNING *`,
    [d.company_name,d.contact_person,d.email,d.phone,d.whatsapp,
     d.country,d.city,d.address,d.website,d.trade_type,
     d.annual_turnover,d.employee_count,d.license_no,
     d.tags,d.products,d.status,d.notes, req.params.id]
  );
  if (!rows.length) return res.status(404).json({ detail: 'Lead not found' });
  res.json(fmt(rows[0]));
});

// ─── PATCH /leads/:id/status ──────────────────────────────────
router.patch('/:id/status', authOptional, async (req, res) => {
  const { status } = req.body;
  const days = parseInt(process.env.FOLLOWUP_DAYS) || 5;
  const nextFollowup = new Date(Date.now() + days * 86400000);

  let sql, vals;
  if (status === 'Contacted') {
    sql  = `UPDATE leads SET status=$1, last_contacted=NOW(),
             next_followup=$2, followup_count=followup_count+1,
             updated_at=NOW() WHERE id=$3 RETURNING *`;
    vals = [status, nextFollowup, req.params.id];
  } else {
    sql  = 'UPDATE leads SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING *';
    vals = [status, req.params.id];
  }
  const { rows } = await query(sql, vals);
  if (!rows.length) return res.status(404).json({ detail: 'Lead not found' });
  res.json(fmt(rows[0]));
});

// ─── DELETE /leads/:id ────────────────────────────────────────
router.delete('/:id', authOptional, async (req, res) => {
  const { rowCount } = await query('DELETE FROM leads WHERE id=$1', [req.params.id]);
  if (!rowCount) return res.status(404).json({ detail: 'Lead not found' });
  res.status(204).send();
});

// ─── POST /leads/:id/notes ────────────────────────────────────
router.post('/:id/notes', authOptional, async (req, res) => {
  const { note, timestamp } = req.body;
  const { rows: existing } = await query('SELECT note_history FROM leads WHERE id=$1', [req.params.id]);
  if (!existing.length) return res.status(404).json({ detail: 'Lead not found' });

  const history = Array.isArray(existing[0].note_history) ? existing[0].note_history : [];
  history.unshift({ note, timestamp: timestamp || new Date().toISOString() });

  await query('UPDATE leads SET note_history=$1, updated_at=NOW() WHERE id=$2',
    [JSON.stringify(history), req.params.id]);
  res.json({ status: 'note added' });
});

// ─── Helpers ──────────────────────────────────────────────────
function sanitize(b) {
  return {
    company_name:    b.company_name   || b.companyName   || '',
    contact_person:  b.contact_person || b.contactPerson || null,
    email:           (b.email || '').toLowerCase().trim(),
    phone:           b.phone    || null,
    whatsapp:        b.whatsapp || null,
    country:         b.country  || 'UAE',
    city:            b.city     || null,
    address:         b.address  || null,
    website:         b.website  || null,
    trade_type:      b.trade_type     || b.tradeType     || null,
    annual_turnover: b.annual_turnover|| b.annualTurnover|| null,
    employee_count:  b.employee_count || b.employeeCount || null,
    license_no:      b.license_no     || b.licenseNo     || null,
    tags:            Array.isArray(b.tags)     ? b.tags     : [],
    products:        Array.isArray(b.products) ? b.products : [],
    status:          b.status || 'New',
    notes:           b.notes  || null,
    source:          b.source || 'manual',
  };
}

function fmt(r) {
  return {
    id: r.id,
    companyName: r.company_name,    company_name: r.company_name,
    contactPerson: r.contact_person, contact_person: r.contact_person,
    email: r.email, phone: r.phone, whatsapp: r.whatsapp,
    country: r.country, city: r.city, address: r.address, website: r.website,
    tradeType: r.trade_type,         trade_type: r.trade_type,
    annualTurnover: r.annual_turnover, annual_turnover: r.annual_turnover,
    employeeCount: r.employee_count,   employee_count: r.employee_count,
    licenseNo: r.license_no,           license_no: r.license_no,
    tags: r.tags || [], products: r.products || [],
    status: r.status, notes: r.notes,
    noteHistory: r.note_history || [], note_history: r.note_history || [],
    followupCount: r.followup_count,   followup_count: r.followup_count,
    lastContacted: r.last_contacted,   last_contacted: r.last_contacted,
    nextFollowup: r.next_followup,     next_followup: r.next_followup,
    source: r.source,
    createdAt: r.created_at, created_at: r.created_at,
  };
}

module.exports = router;
