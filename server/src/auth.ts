import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { config } from './config.js';
import { pool } from './db.js';
import { createSlidingLimiter } from './rateLimit.js';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: 'fan' | 'admin';
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  role: 'fan' | 'admin';
}

const signupSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(8).max(128),
  name: z.string().trim().min(1).max(80),
});
const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
});

function toUser(row: UserRow): AuthUser {
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, config.jwtSecret, { expiresIn: '7d' });
}

function unauthorized(res: Parameters<RequestHandler>[1]): void {
  res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
}

export const requireAuth: RequestHandler = async (req, res, next) => {
  try {
    const match = req.header('authorization')?.match(/^Bearer\s+(.+)$/i);
    if (!match) {
      unauthorized(res);
      return;
    }
    let sub: unknown;
    try {
      const payload = jwt.verify(match[1], config.jwtSecret);
      sub = typeof payload === 'object' && payload !== null && 'sub' in payload
        ? (payload as { sub?: unknown }).sub
        : undefined;
    } catch {
      unauthorized(res);
      return;
    }
    if (!z.uuid().safeParse(sub).success) {
      unauthorized(res);
      return;
    }
    const { rows } = await pool.query<UserRow>(
      'SELECT id, email, password_hash, name, role FROM users WHERE id = $1',
      [sub],
    );
    if (rows.length === 0) {
      unauthorized(res);
      return;
    }
    req.user = toUser(rows[0]);
    next();
  } catch (err) {
    next(err);
  }
};

export function requireRole(role: AuthUser['role']): RequestHandler {
  return (req, res, next) => {
    if (!req.user || req.user.role !== role) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Insufficient permissions' } });
      return;
    }
    next();
  };
}

const loginLimiter = createSlidingLimiter({
  limit: 10,
  windowMs: 60_000,
  key: (req) => `${req.ip ?? 'unknown'}:${String(req.body?.email ?? '').toLowerCase()}`,
  code: 'RATE_LIMITED',
  message: 'Too many login attempts',
});
const signupLimiter = createSlidingLimiter({
  limit: 30,
  windowMs: 60_000,
  key: (req) => req.ip ?? 'unknown',
  code: 'RATE_LIMITED',
  message: 'Too many signup attempts',
});

export const authRouter = Router();

authRouter.post('/signup', signupLimiter, async (req, res, next) => {
  try {
    const input = signupSchema.parse(req.body);
    const email = input.email.trim().toLowerCase();
    const hash = await bcrypt.hash(input.password, 10);
    const { rows } = await pool.query<UserRow>(
      `INSERT INTO users (email, password_hash, name, role)
       VALUES ($1, $2, $3, 'fan')
       RETURNING id, email, password_hash, name, role`,
      [email, hash, input.name],
    );
    const user = toUser(rows[0]);
    res.status(201).json({ token: signToken(user.id), user });
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === '23505') {
      res.status(409).json({ error: { code: 'EMAIL_EXISTS', message: 'Email already registered' } });
      return;
    }
    next(err);
  }
});

authRouter.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const email = input.email.trim().toLowerCase();
    const { rows } = await pool.query<UserRow>(
      'SELECT id, email, password_hash, name, role FROM users WHERE email = $1',
      [email],
    );
    const valid = rows.length > 0 && await bcrypt.compare(input.password, rows[0].password_hash);
    if (!valid) {
      res.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
      return;
    }
    const user = toUser(rows[0]);
    res.json({ token: signToken(user.id), user });
  } catch (err) {
    next(err);
  }
});
