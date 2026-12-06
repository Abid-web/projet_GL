import { Router } from 'express'

import { db } from '../db.js'
import {
  clearAllSessions,
  consumeEmailToken,
  endSession,
  hashPassword,
  isDev,
  issueEmailToken,
  publicUser,
  requireAuth,
  startSession,
  verifyPassword,
} from '../lib/auth.js'
import { newId, nowIso } from '../lib/core.js'
import { asyncHandler, HttpError, parse } from '../lib/http.js'
import {
  changePasswordSchema,
  deleteAccountSchema,
  emailOnlySchema,
  resetPasswordSchema,
  signinSchema,
  signupSchema,
} from '../lib/validate.js'

const router = Router()

const verifyPath = (token) => `/verify-email?token=${token}`
const resetPath = (token) => `/reset-password?token=${token}`

router.post(
  '/signup',
  asyncHandler(async (req, res) => {
    const { name, email, password } = parse(signupSchema, req.body)

    if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
      throw new HttpError(409, 'An account with that email already exists.')
    }

    const userId = newId()
    const createdAt = nowIso()
    const passwordHash = await hashPassword(password)

    db.transaction(() => {
      db.prepare(
        'INSERT INTO users (id, email, password_hash, name, created_at) VALUES (?, ?, ?, ?, ?)',
      ).run(userId, email, passwordHash, name, createdAt)
      db.prepare('INSERT INTO user_preferences (user_id) VALUES (?)').run(userId)
    })()

    startSession(res, userId)
    const token = issueEmailToken(userId, 'verify', 60 * 24)
    console.log(`[taskflow] verify link for ${email}: ${verifyPath(token)}`)

    res.status(201).json({
      user: publicUser(userId),
      devVerifyPath: isDev ? verifyPath(token) : undefined,
    })
  }),
)

router.post(
  '/signin',
  asyncHandler(async (req, res) => {
    const { email, password, remember } = parse(signinSchema, req.body)
    const user = db.prepare('SELECT id, password_hash AS passwordHash FROM users WHERE email = ?').get(email)

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new HttpError(401, 'Email or password is incorrect.')
    }

    startSession(res, user.id, remember !== false)
    res.json({ user: publicUser(user.id) })
  }),
)

router.post('/signout', (req, res) => {
  endSession(req, res)
  res.json({ ok: true })
})

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.userId) })
})

router.post(
  '/verify-email',
  asyncHandler(async (req, res) => {
    const token = String(req.body?.token ?? '')
    if (!token) throw new HttpError(422, 'This verification link is incomplete.')
    const userId = consumeEmailToken(token, 'verify')
    db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(userId)
    res.json({ user: publicUser(userId) })
  }),
)

router.post(
  '/resend-verification',
  requireAuth,
  asyncHandler(async (req, res) => {
    const user = publicUser(req.userId)
    if (user.emailVerified) return res.json({ alreadyVerified: true })
    const token = issueEmailToken(req.userId, 'verify', 60 * 24)
    console.log(`[taskflow] verify link for ${user.email}: ${verifyPath(token)}`)
    res.json({ devVerifyPath: isDev ? verifyPath(token) : undefined })
  }),
)

router.post(
  '/forgot-password',
  asyncHandler(async (req, res) => {
    const { email } = parse(emailOnlySchema, req.body)
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email)
    if (!user) return res.json({ ok: true, devResetPath: undefined })

    const token = issueEmailToken(user.id, 'reset', 60)
    console.log(`[taskflow] reset link for ${email}: ${resetPath(token)}`)
    res.json({ ok: true, devResetPath: isDev ? resetPath(token) : undefined })
  }),
)

router.post(
  '/reset-password',
  asyncHandler(async (req, res) => {
    const { token, password } = parse(resetPasswordSchema, req.body)
    const userId = consumeEmailToken(token, 'reset')
    const passwordHash = await hashPassword(password)

    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userId)
    clearAllSessions(userId)
    res.json({ ok: true })
  }),
)

router.patch(
  '/password',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { currentPassword, password } = parse(changePasswordSchema, req.body)
    const user = db
      .prepare('SELECT password_hash AS passwordHash FROM users WHERE id = ?')
      .get(req.userId)

    if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new HttpError(401, 'Your current password is incorrect.')
    }

    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      await hashPassword(password),
      req.userId,
    )
    res.json({ ok: true })
  }),
)

router.delete(
  '/account',
  requireAuth,
  asyncHandler(async (req, res) => {
    const { password } = parse(deleteAccountSchema, req.body)
    const user = db
      .prepare('SELECT password_hash AS passwordHash FROM users WHERE id = ?')
      .get(req.userId)

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new HttpError(401, 'That password is incorrect.')
    }

    db.prepare('DELETE FROM users WHERE id = ?').run(req.userId)
    endSession(req, res)
    res.json({ ok: true })
  }),
)

export default router
