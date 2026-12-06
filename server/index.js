import './lib/env.js'

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import cookieParser from 'cookie-parser'
import express from 'express'

import { db } from './db.js'
import { HttpError } from './lib/http.js'
import agentRoutes from './routes/agent.js'
import analyticsRoutes from './routes/analytics.js'
import authRoutes from './routes/auth.js'
import focusRoutes from './routes/focus.js'
import meRoutes from './routes/me.js'
import notificationRoutes from './routes/notifications.js'
import projectRoutes from './routes/projects.js'
import searchRoutes from './routes/search.js'
import taskRoutes from './routes/tasks.js'
import taxonomyRoutes from './routes/taxonomy.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const app = express()

app.disable('x-powered-by')
app.use(express.json({ limit: '1mb' }))
app.use(cookieParser())
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  next()
})

const buckets = new Map()
function rateLimit({ windowMs = 60_000, max = 60 } = {}) {
  return (req, res, next) => {
    const key = `${req.ip ?? 'local'}:${req.baseUrl}`
    const now = Date.now()
    const bucket = buckets.get(key) ?? { count: 0, reset: now + windowMs }
    if (now > bucket.reset) {
      bucket.count = 0
      bucket.reset = now + windowMs
    }
    bucket.count += 1
    buckets.set(key, bucket)
    if (bucket.count > max) {
      return res
        .status(429)
        .json({ error: 'Too many attempts. Take a breath and try again in a minute.' })
    }
    next()
  }
}

app.get('/api/public/stats', (req, res) => {
  const tasksCompleted = db
    .prepare("SELECT COUNT(*) AS value FROM tasks WHERE status = 'done' AND deleted_at IS NULL")
    .get()
  const focusMinutes = db
    .prepare(
      "SELECT COALESCE(SUM(duration_minutes), 0) AS value FROM focus_sessions WHERE mode = 'focus' AND completed = 1",
    )
    .get()
  const tasksCreated = db.prepare('SELECT COUNT(*) AS value FROM tasks').get()

  res.json({
    tasksCompleted: Number(tasksCompleted?.value ?? 0),
    focusMinutes: Number(focusMinutes?.value ?? 0),
    tasksCreated: Number(tasksCreated?.value ?? 0),
  })
})

app.use('/api/auth', rateLimit({ windowMs: 60_000, max: 40 }), authRoutes)
app.use('/api/me', meRoutes)
app.use('/api/tasks', taskRoutes)
app.use('/api/projects', projectRoutes)
app.use('/api/taxonomy', taxonomyRoutes)
app.use('/api/notifications', notificationRoutes)
app.use('/api/focus', focusRoutes)
app.use('/api/analytics', analyticsRoutes)
app.use('/api/search', searchRoutes)
app.use('/api/agent', rateLimit({ windowMs: 60_000, max: 30 }), agentRoutes)

app.use('/api', (req, res) => res.status(404).json({ error: 'This endpoint does not exist.' }))

const dist = path.join(here, '..', 'dist')
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }))
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')))
}

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, details: err.details })
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'That request body is not valid JSON.' })
  }
  console.error('[taskflow]', err)
  res.status(500).json({ error: 'Something went wrong on our side.' })
})

const port = Number(process.env.PORT) || 8787
app.listen(port, '127.0.0.1', () => {
  console.log(`[taskflow] API ready on http://127.0.0.1:${port}`)
})
