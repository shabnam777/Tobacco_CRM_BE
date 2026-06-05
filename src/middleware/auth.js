const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const JWT_SECRET  = process.env.JWT_SECRET  || 'change-this-secret-min-32-chars';
const JWT_EXPIRES = process.env.JWT_EXPIRES_IN || '7d';

const hashPassword   = (p) => bcrypt.hashSync(p, 12);
const verifyPassword = (plain, hash) => bcrypt.compareSync(plain, hash);
const createToken    = (userId) => jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: JWT_EXPIRES });

function verifyToken(token) {
  try { return jwt.verify(token, JWT_SECRET); }
  catch { return null; }
}

// Optional — works without token too
function authOptional(req, res, next) {
  const h = req.headers.authorization;
  if (h?.startsWith('Bearer ')) {
    const p = verifyToken(h.slice(7));
    if (p) req.userId = p.sub;
  }
  next();
}

// Required
function authRequired(req, res, next) {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) return res.status(401).json({ detail: 'Authentication required' });
  const p = verifyToken(h.slice(7));
  if (!p) return res.status(401).json({ detail: 'Invalid or expired token' });
  req.userId = p.sub;
  next();
}

module.exports = { hashPassword, verifyPassword, createToken, authOptional, authRequired };
