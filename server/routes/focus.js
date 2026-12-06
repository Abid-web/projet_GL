import { Router } from 'express'

import { db } from '../db.js'
import { requireAuth } from '../lib/auth.js'
import { addDaysToKey, newId, nowIso, todayKey } from '../lib/core.js'
import { asyncHandler, parse } from '../lib/http.js'
import { activityDates, streakFrom } from '../lib/insights.js'
import { focusSessionSchema } from '../lib/validate.js'

const router = Router()
router.use(requireAuth)

function focusStats(userId) {
  const today = todayKey()
  const weekStart = addDaysToKey(today, -6)

  const todayRow = db
    .prepare(
      `SELECT COALESCE(SUM(duration_minutes), 0) AS minutes, COUNT(*) AS sessions
       FROM focus_sessions WHERE user_id = ? AND mode = 'focus' AND completed = 1 AND ended_on = ?`,
    )
    .get(userId, today)

  const weekRow = db
    .prepare(
      `SELECT COALESCE(SUM(duration_minutes), 0) AS minutes, COUNT(*) AS sessions
       FROM focus_sessions WHERE user_id = ? AND mode = 'focus' AND completed = 1 AND ended_on >= ?`,
    )
    .get(userId, weekStart)

  const totalRow = db
    .prepare(
      `SELECT COALESCE(SUM(duration_minutes), 0) AS minutes, COUNT(*) AS sessions
       FROM focus_sessions WHERE user_id = ? AND mode = 'focus' AND completed = 1`,
    )
    .get(userId)

  return {
    todayMinutes: Number(todayRow?.minutes ?? 0),
    todaySessions: Number(todayRow?.sessions ?? 0),
    weekMinutes: Number(weekRow?.minutes ?? 0),
    weekSessions: Number(weekRow?.sessions ?? 0),
    totalMinutes: Number(totalRow?.minutes ?? 0),
    totalSessions: Number(totalRow?.sessions ?? 0),
    streak: streakFrom(activityDates(userId), today),
  }
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const sessions = db
      .prepare(
        `SELECT f.id, f.mode, f.duration_minutes AS durationMinutes, f.completed,
                f.started_at AS startedAt, f.ended_at AS endedAt, f.ended_on AS endedOn,
                f.task_id AS taskId, t.title AS taskTitle
         FROM focus_sessions f LEFT JOIN tasks t ON t.id = f.task_id
         WHERE f.user_id = ?
         ORDER BY f.ended_at DESC LIMIT 25`,
      )
      .all(req.userId)

    res.json({ sessions, stats: focusStats(req.userId) })
  }),
)

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = parse(focusSessionSchema, req.body)
    const endedAt = new Date()
    const startedAt = input.startedAt
      ? new Date(input.startedAt)
      : new Date(endedAt.getTime() - input.durationMinutes * 60_000)

    db.prepare(
      `INSERT INTO focus_sessions (id, user_id, task_id, mode, duration_minutes, completed, started_at, ended_at, ended_on)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      newId(),
      req.userId,
      input.taskId ?? null,
      input.mode ?? 'focus',
      input.durationMinutes,
      input.completed === false ? 0 : 1,
      startedAt.toISOString(),
      endedAt.toISOString(),
      todayKey(),
    )

    const sessions = db
      .prepare(
        `SELECT f.id, f.mode, f.duration_minutes AS durationMinutes, f.completed,
                f.started_at AS startedAt, f.ended_at AS endedAt, f.ended_on AS endedOn,
                f.task_id AS taskId, t.title AS taskTitle
         FROM focus_sessions f LEFT JOIN tasks t ON t.id = f.task_id
         WHERE f.user_id = ?
         ORDER BY f.ended_at DESC LIMIT 25`,
      )
      .all(req.userId)

    res.status(201).json({ sessions, stats: focusStats(req.userId), savedAt: nowIso() })
  }),
)

export default router
