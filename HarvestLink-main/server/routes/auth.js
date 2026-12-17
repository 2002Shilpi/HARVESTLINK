import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from '../db/database.js';
import { JWT_SECRET, JWT_EXPIRY, authenticateToken, requireRole } from '../middleware/auth.js';

const router = Router();
const VALID_ORG_TYPES = new Set(['individual', 'fpo', 'processor', 'institutional_buyer', 'mandi_trader']);

function sanitizeString(str) {
  if (typeof str !== 'string') return '';
  return str.trim().replace(/[<>]/g, '');
}

function mapUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    email: row.email,
    lat: row.lat ?? null,
    lng: row.lng ?? null,
    organizationType: row.organization_type ?? row.organizationType ?? 'individual',
    organizationName: row.organization_name ?? row.organizationName ?? null,
    credentialId: row.credential_id ?? row.credentialId ?? null,
    verificationStatus: row.verification_status ?? row.verificationStatus ?? 'unverified',
    verifiedAt: row.verified_at ?? row.verifiedAt ?? null,
  };
}

router.post('/register', async (req, res, next) => {
  try {
    const name = sanitizeString(req.body.name);
    const email = sanitizeString(req.body.email).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const role = sanitizeString(req.body.role);
    const lat = req.body.lat === undefined || req.body.lat === null ? null : parseFloat(req.body.lat);
    const lng = req.body.lng === undefined || req.body.lng === null ? null : parseFloat(req.body.lng);
    const organizationType = req.body.organizationType === undefined || req.body.organizationType === ''
      ? 'individual'
      : sanitizeString(req.body.organizationType);
    const organizationName = sanitizeString(req.body.organizationName) || null;
    const credentialId = sanitizeString(req.body.credentialId) || null;

    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email and password are required.' });
    }
    if (!['farmer', 'buyer', 'logistics'].includes(role)) {
      return res.status(400).json({ error: 'Role must be farmer, buyer or logistics.' });
    }
    if (!VALID_ORG_TYPES.has(organizationType)) {
      return res.status(400).json({ error: 'Invalid organizationType.' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if ((lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90))
      || (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180))) {
      return res.status(400).json({ error: 'Invalid location coordinates.' });
    }

    const existing = await pool.query('SELECT id FROM users WHERE email = $1 LIMIT 1', [email]);
    if (existing.rows[0]) return res.status(409).json({ error: 'Email already registered.' });

    const password_hash = await bcrypt.hash(password, 10);
    const initialStatus = credentialId ? 'pending' : 'unverified';
    const { rows } = await pool.query(
      `INSERT INTO users (name, role, email, password_hash, lat, lng, organization_type, organization_name, credential_id, verification_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, name, role, email, lat, lng, organization_type, organization_name, credential_id, verification_status, verified_at`,
      [name, role, email, password_hash, lat, lng, organizationType, organizationName, credentialId, initialStatus]
    );
    const user = mapUserRow(rows[0]);
    const token = jwt.sign({ id: user.id, name: user.name, role: user.role }, JWT_SECRET, { expiresIn: JWT_EXPIRY });
    return res.status(201).json({ token, user });
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'Email already registered.' });
    next(err);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const email    = sanitizeString(req.body.email).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const { rows } = await pool.query(
      `SELECT id, name, role, email, lat, lng, password_hash,
              organization_type, organization_name, credential_id, verification_status, verified_at
       FROM users
       WHERE email = $1
       LIMIT 1`,
      [email]
    );
    const userRow = rows[0];

    if (!userRow) {
      await bcrypt.compare(password, '$2b$10$invalidhashforstringcomparisontiming');
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const passwordMatch = await bcrypt.compare(password, userRow.password_hash);
    if (!passwordMatch) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = mapUserRow(userRow);
    const payload = { id: user.id, name: user.name, role: user.role };
    const token   = jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRY });

    return res.json({ token, user });
  } catch (err) {
    next(err);
  }
});

router.post('/dev-login', async (req, res, next) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(404).json({ error: 'Endpoint not found.' });
  }

  const demoEmails = {
    farmer: 'farmer@demo.com',
    buyer: 'buyer@demo.com',
    admin: 'admin@demo.com',
  };
  const email = demoEmails[sanitizeString(req.body.role)];
  if (!email) return res.status(400).json({ error: 'Unknown demo account.' });

  try {
    const { rows } = await pool.query(
      `SELECT id, name, role, email, lat, lng, organization_type, organization_name, credential_id, verification_status, verified_at
       FROM users WHERE email = $1 LIMIT 1`,
      [email]
    );
    const user = mapUserRow(rows[0]);
    if (!user) return res.status(404).json({ error: 'Demo account is not seeded. Run npm run db:seed.' });

    const token = jwt.sign({ id: user.id, name: user.name, role: user.role }, JWT_SECRET, { expiresIn: JWT_EXPIRY });
    return res.json({ token, user });
  } catch (err) {
    next(err);
  }
});

router.get('/me', async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token      = authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null;

    if (!token) {
      return res.status(401).json({ error: 'No token provided.' });
    }

    const decoded = jwt.verify(token, JWT_SECRET);

    const { rows } = await pool.query(
      `SELECT id, name, role, email, lat, lng, organization_type, organization_name, credential_id, verification_status, verified_at
       FROM users WHERE id = $1 LIMIT 1`,
      [decoded.id]
    );
    const user = mapUserRow(rows[0]);

    if (!user) return res.status(404).json({ error: 'User not found.' });
    return res.json({ user });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired.' });
    }
    if (err.name === 'JsonWebTokenError') {
      return res.status(401).json({ error: 'Invalid token.' });
    }
    next(err);
  }
});

router.patch('/credentials', authenticateToken, async (req, res, next) => {
  try {
    const organizationType = req.body.organizationType === undefined || req.body.organizationType === ''
      ? 'individual'
      : sanitizeString(req.body.organizationType);
    const organizationName = sanitizeString(req.body.organizationName) || null;
    const credentialId = sanitizeString(req.body.credentialId);

    if (!VALID_ORG_TYPES.has(organizationType)) {
      return res.status(400).json({ error: 'Invalid organizationType.' });
    }
    if (!credentialId) {
      return res.status(400).json({ error: 'A credential / registration ID (APMC license, FPO registration, or GSTIN) is required.' });
    }

    const { rows } = await pool.query(
      `UPDATE users
       SET organization_type = $1,
           organization_name = $2,
           credential_id = $3,
           verification_status = 'pending',
           verified_at = NULL,
           verified_by = NULL
       WHERE id = $4
       RETURNING id, name, role, email, lat, lng, organization_type, organization_name, credential_id, verification_status, verified_at`,
      [organizationType, organizationName, credentialId, req.user.id]
    );
    return res.json({ user: mapUserRow(rows[0]) });
  } catch (err) {
    next(err);
  }
});

router.get('/verifications', authenticateToken, requireRole('logistics'), async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, name, role, email, organization_type, organization_name, credential_id, verification_status, verified_at, created_at
       FROM users
       WHERE credential_id IS NOT NULL OR verification_status != 'unverified' OR organization_type != 'individual'
       ORDER BY CASE verification_status WHEN 'pending' THEN 0 WHEN 'verified' THEN 1 ELSE 2 END, created_at DESC`
    );
    return res.json({ users: rows.map((row) => ({ ...mapUserRow(row), createdAt: row.created_at })) });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id/verification', authenticateToken, requireRole('logistics'), async (req, res, next) => {
  try {
    const targetUserId = Number(req.params.id);
    const status = sanitizeString(req.body.verificationStatus);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      return res.status(400).json({ error: 'Invalid user id.' });
    }
    if (!['verified', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'verificationStatus must be verified or rejected.' });
    }

    const { rows } = await pool.query(
      `UPDATE users
       SET verification_status = $1,
           verified_at = CASE WHEN $1 = 'verified' THEN NOW() ELSE NULL END,
           verified_by = $2
       WHERE id = $3
       RETURNING id, name, role, email, lat, lng, organization_type, organization_name, credential_id, verification_status, verified_at`,
      [status, req.user.id, targetUserId]
    );
    if (!rows[0]) return res.status(404).json({ error: 'User not found.' });
    return res.json({ user: mapUserRow(rows[0]) });
  } catch (err) {
    next(err);
  }
});

export default router;
