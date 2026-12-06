import { Router } from 'express'

import { db } from '../db.js'
import { requireAuth } from '../lib/auth.js'
import { todayKey } from '../lib/core.js'
import { asyncHandler } from '../lib/http.js'
import { activityDates, daySeries, streakFrom } from '../lib/insights.js'

const router = Router()
router.use(requireAuth)

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const userId = req.userId
    const today = todayKey()
    const days = [7, 30, 90].includes(Number(req.query.days)) ? Number(req.query.days) : 7
    const dates = daySeries(days, today)
    const start = dates[0]

    const completedMap = new Map(
      db
        .prepare(
          `SELECT completed_on AS day, COUNT(*) AS total FROM tasks
           WHERE user_id = ? AND completed_on IS NOT NULL AND completed_on >= ?
             AND deleted_at IS NULL GROUP BY completed_on`,
        )
        .all(userId, start)
        .map((row) => [row.day, Number(row.total)]),
    )

    const createdMap = new Map(
      db
        .prepare(
          `SELECT created_on AS day, COUNT(*) AS total FROM tasks
           WHERE user_id = ? AND created_on >= ? AND deleted_at IS NULL AND parent_id IS NULL
           GROUP BY created_on`,
        )
        .all(userId, start)
        .map((row) => [row.day, Number(row.total)]),
    )

    const focusMap = new Map(
      db
        .prepare(
          `SELECT ended_on AS day, SUM(duration_minutes) AS minutes FROM focus_sessions
           WHERE user_id = ? AND mode = 'focus' AND completed = 1 AND ended_on >= ?
           GROUP BY ended_on`,
        )
        .all(userId, start)
        .map((row) => [row.day, Number(row.minutes ?? 0)]),
    )

    const daily = dates.map((date) => ({
      date,
      completed: completedMap.get(date) ?? 0,
      created: createdMap.get(date) ?? 0,
      focusMinutes: focusMap.get(date) ?? 0,
    }))

    const totals = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS completed,
                SUM(CASE WHEN status != 'done' AND due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END) AS overdue,
                SUM(CASE WHEN status != 'done' AND due_date = ? THEN 1 ELSE 0 END) AS dueToday
         FROM tasks
         WHERE user_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND parent_id IS NULL`,
      )
      .get(today, today, userId)

    const byPriority = db
      .prepare(
        `SELECT priority, COUNT(*) AS total,
                SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS completed
         FROM tasks
         WHERE user_id = ? AND deleted_at IS NULL AND archived_at IS NULL AND parent_id IS NULL
         GROUP BY priority`,
      )
      .all(userId)

    const byProject = db
      .prepare(
        `SELECT p.id, p.name, p.color, COUNT(t.id) AS total,
                SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END) AS completed
         FROM projects p
         LEFT JOIN tasks t ON t.project_id = p.id AND t.deleted_at IS NULL AND t.archived_at IS NULL AND t.parent_id IS NULL
         WHERE p.user_id = ? AND p.status = 'active'
         GROUP BY p.id ORDER BY total DESC LIMIT 6`,
      )
      .all(userId)

    const total = Number(totals?.total ?? 0)
    const completed = Number(totals?.completed ?? 0)
    const focusMinutes = daily.reduce((sum, entry) => sum + entry.focusMinutes, 0)

    res.json({
      range: days,
      today,
      totals: {
        total,
        completed,
        pending: total - completed,
        overdue: Number(totals?.overdue ?? 0),
        dueToday: Number(totals?.dueToday ?? 0),
        completionRate: total ? completed / total : 0,
        focusMinutes,
        streak: streakFrom(activityDates(userId), today),
      },
      daily,
      byPriority,
      byProject,
    })
  }),
)

export default router
