import bcrypt from 'bcryptjs'

import { db } from '../db.js'
import { newId, nowIso, randomToken, sha256 } from './core.js'
import { HttpError } from './http.js'

export const SESSION_COOKIE = 'tf_session'
const SESSION_DAYS = 30

export const isDev = process.env.NODE_ENV !== 'production'

export const hashPassword = (value) => bcrypt.hash(value, 11)
export const verifyPassword = (value, hash) => bcrypt.compare(value, hash)

const numberToBool = (value) => Number(value) === 1

export function startSession(res, userId, remember = true) {
  const token = randomToken()
  const createdAt = new Date()
  const expiresAt = new Date(createdAt.getTime() + SESSION_DAYS * 86_400_000)

  db.prepare(
    'INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)',
  ).run(newId(), userId, sha256(token), createdAt.toISOString(), expiresAt.toISOString())

  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    ...(remember ? { maxAge: SESSION_DAYS * 86_400_000 } : {}),
  })
}

export function endSession(req, res) {
  const token = req.cookies?.[SESSION_COOKIE]
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token))
  res.clearCookie(SESSION_COOKIE, { path: '/' })
}

export function clearAllSessions(userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
}

export function userFromCookies(cookies) {
  const token = cookies?.[SESSION_COOKIE]
  if (!token) return null
  const tokenHash = sha256(token)
  const row = db
    .prepare('SELECT user_id AS userId, expires_at AS expiresAt FROM sessions WHERE token_hash = ?')
    .get(tokenHash)
  if (!row) return null
  if (new Date(row.expiresAt).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
    return null
  }
  return row.userId
}

export function requireAuth(req, res, next) {
  const userId = userFromCookies(req.cookies)
  if (!userId) return next(new HttpError(401, 'You need to be signed in.'))
  req.userId = userId
  next()
}

export function publicUser(userId) {
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.avatar_url AS avatarUrl, u.email_verified AS emailVerified,
              u.created_at AS createdAt, u.onboarded_at AS onboardedAt,
              p.theme, p.language, p.timezone, p.week_start AS weekStart, p.date_format AS dateFormat,
              p.work_style AS workStyle, p.work_start AS workStart, p.work_end AS workEnd, p.goals,
              p.role, p.team_size AS teamSize, p.bio, p.email_notifications AS emailNotifications,
              p.in_app_notifications AS inAppNotifications, p.reminder_lead_minutes AS reminderLeadMinutes,
              p.density, p.reduce_motion AS reduceMotion, p.accent
       FROM users u LEFT JOIN user_preferences p ON p.user_id = u.id
       WHERE u.id = ?`,
    )
    .get(userId)

  if (!row) return null

  let goals = []
  try {
    goals = JSON.parse(row.goals ?? '[]')
  } catch {
    goals = []
  }

  return {
    id: row.id,
    email: row.email,
    name: row.name,
    avatarUrl: row.avatarUrl,
    emailVerified: numberToBool(row.emailVerified),
    createdAt: row.createdAt,
    onboardedAt: row.onboardedAt,
    preferences: {
      theme: row.theme ?? 'dark',
      language: row.language ?? 'en',
      timezone: row.timezone ?? 'Europe/Paris',
      weekStart: row.weekStart ?? 1,
      dateFormat: row.dateFormat ?? 'dd/MM/yyyy',
      workStyle: row.workStyle ?? null,
      workStart: row.workStart ?? '09:00',
      workEnd: row.workEnd ?? '18:00',
      goals: Array.isArray(goals) ? goals : [],
      role: row.role ?? null,
      teamSize: row.teamSize ?? null,
      bio: row.bio ?? null,
      emailNotifications: numberToBool(row.emailNotifications ?? 1),
      inAppNotifications: numberToBool(row.inAppNotifications ?? 1),
      reminderLeadMinutes: row.reminderLeadMinutes ?? 30,
      density: row.density ?? 'comfortable',
      reduceMotion: numberToBool(row.reduceMotion ?? 0),
      accent: row.accent ?? 'violet',
    },
  }
}

export function issueEmailToken(userId, kind, ttlMinutes = 60) {
  db.prepare('DELETE FROM email_tokens WHERE user_id = ? AND kind = ? AND used_at IS NULL').run(
    userId,
    kind,
  )
  const token = randomToken()
  db.prepare(
    'INSERT INTO email_tokens (id, user_id, kind, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    newId(),
    userId,
    kind,
    sha256(token),
    new Date(Date.now() + ttlMinutes * 60_000).toISOString(),
    nowIso(),
  )
  return token
}

export function consumeEmailToken(token, kind) {
  const row = db
    .prepare(
      'SELECT id, user_id AS userId, expires_at AS expiresAt, used_at AS usedAt FROM email_tokens WHERE token_hash = ? AND kind = ?',
    )
    .get(sha256(token), kind)

  if (!row || row.usedAt) throw new HttpError(400, 'This link is invalid or already used.')
  if (new Date(row.expiresAt).getTime() < Date.now())
    throw new HttpError(400, 'This link has expired. Ask for a fresh one.')

  db.prepare('UPDATE email_tokens SET used_at = ? WHERE id = ?').run(nowIso(), row.id)
  return row.userId
}
