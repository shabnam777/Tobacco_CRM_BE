const express = require('express');
const router  = express.Router();
const { query } = require('../db/pool');
const { hashPassword, verifyPassword, createToken } = require('../middleware/auth');

// POST /auth/login
router.post('/login', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.status(400).json({ detail: 'Email and password required' });

  let { rows } = await query('SELECT * FROM users WHERE email=$1 AND is_active=TRUE', [email.toLowerCase()]);

  // Auto-create default user on first run
  if (rows.length === 0) {
    const hash = hashPassword('password123');
    const ins  = await query(
      `INSERT INTO users (name, email, password_hash, company_name, role)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT (email) DO NOTHING RETURNING *`,
      ['Export Manager', 'admin@tobaccocrm.in', hash, 'Premium Tobacco Exports India', 'admin']
    );
    rows = ins.rows;
    if (rows.length === 0) {
      const sel = await query('SELECT * FROM users WHERE email=$1', [email.toLowerCase()]);
      rows = sel.rows;
    }
  }

  if (rows.length === 0 || !verifyPassword(password, rows[0].password_hash))
    return res.status(401).json({ detail: 'Invalid credentials' });

  const user  = rows[0];
  const token = createToken(user.id);
  res.json({
    access_token: token,
    token_type: 'bearer',
    user: { id: user.id, name: user.name, email: user.email, companyName: user.company_name },
  });
});

// POST /auth/register
router.post('/register', async (req, res) => {
  const { name, email, password, company_name } = req.body;
  const existing = await query('SELECT id FROM users WHERE email=$1', [email.toLowerCase()]);
  if (existing.rows.length > 0)
    return res.status(400).json({ detail: 'Email already registered' });

  const hash = hashPassword(password);
  const { rows } = await query(
    'INSERT INTO users(name,email,password_hash,company_name) VALUES($1,$2,$3,$4) RETURNING *',
    [name, email.toLowerCase(), hash, company_name || null]
  );
  const token = createToken(rows[0].id);
  res.status(201).json({ access_token: token, token_type: 'bearer',
    user: { id: rows[0].id, name: rows[0].name, email: rows[0].email } });
});

module.exports = router;
