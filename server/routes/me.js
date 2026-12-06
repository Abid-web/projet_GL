import { Router } from 'express'

import { db } from '../db.js'
import { publicUser, requireAuth } from '../lib/auth.js'
import { nowIso, todayKey } from '../lib/core.js'
import { asyncHandler, parse } from '../lib/http.js'
import { preferencesSchema, profileSchema } from '../lib/validate.js'

const router = Router()
router.use(requireAuth)

router.patch(
  '/profile',
  asyncHandler(async (req, res) => {
    const input = parse(profileSchema, req.body)
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(input.name, req.userId)
    res.json({ user: publicUser(req.userId) })
  }),
)

const FIELD_MAP = {
  theme: 'theme',
  language: 'language',
  timezone: 'timezone',
  weekStart: 'week_start',
  dateFormat: 'date_format',
  workStyle: 'work_style',
  workStart: 'work_start',
  workEnd: 'work_end',
  role: 'role',
  teamSize: 'team_size',
  bio: 'bio',
  emailNotifications: 'email_notifications',
  inAppNotifications: 'in_app_notifications',
  reminderLeadMinutes: 'reminder_lead_minutes',
  density: 'density',
  reduceMotion: 'reduce_motion',
  accent: 'accent',
}

router.patch(
  '/preferences',
  asyncHandler(async (req, res) => {
    const input = parse(preferencesSchema, req.body)
    const sets = []
    const values = []

    for (const [key, column] of Object.entries(FIELD_MAP)) {
      if (!(key in input)) continue
      sets.push(`${column} = ?`)
      const value = input[key]
      values.push(typeof value === 'boolean' ? Number(value) : (value ?? null))
    }

    if ('goals' in input) {
      sets.push('goals = ?')
      values.push(JSON.stringify(input.goals ?? []))
    }

    if (sets.length) {
      db.prepare(`UPDATE user_preferences SET ${sets.join(', ')} WHERE user_id = ?`).run(
        ...values,
        req.userId,
      )
    }

    res.json({ user: publicUser(req.userId) })
  }),
)

router.post(
  '/onboarding',
  asyncHandler(async (req, res) => {
    db.prepare('UPDATE users SET onboarded_at = COALESCE(onboarded_at, ?) WHERE id = ?').run(
      nowIso(),
      req.userId,
    )
    if (req.body?.preferences) {
      const input = parse(preferencesSchema, req.body.preferences)
      const sets = []
      const values = []
      for (const [key, column] of Object.entries(FIELD_MAP)) {
        if (!(key in input)) continue
        sets.push(`${column} = ?`)
        const value = input[key]
        values.push(typeof value === 'boolean' ? Number(value) : (value ?? null))
      }
      if ('goals' in input) {
        sets.push('goals = ?')
        values.push(JSON.stringify(input.goals ?? []))
      }
      if (sets.length) {
        db.prepare(`UPDATE user_preferences SET ${sets.join(', ')} WHERE user_id = ?`).run(
          ...values,
          req.userId,
        )
      }
    }
    res.json({ user: publicUser(req.userId) })
  }),
)

router.get(
  '/export',
  asyncHandler(async (req, res) => {
    const userId = req.userId
    const payload = {
      exportedAt: nowIso(),
      profile: publicUser(userId),
      projects: db
        .prepare(
          'SELECT id, name, description, color, icon, deadline, status, created_at AS createdAt FROM projects WHERE user_id = ?',
        )
        .all(userId),
      tasks: db
        .prepare(
          `SELECT id, project_id AS projectId, parent_id AS parentId, title, description, notes,
                  status, priority, due_date AS dueDate, due_time AS dueTime, reminder_at AS reminderAt,
                  recurrence, completed_at AS completedAt, archived_at AS archivedAt, deleted_at AS deletedAt,
                  created_at AS createdAt
           FROM tasks WHERE user_id = ?`,
        )
        .all(userId),
      categories: db
        .prepare('SELECT id, name, color FROM categories WHERE user_id = ?')
        .all(userId),
      tags: db.prepare('SELECT id, name FROM tags WHERE user_id = ?').all(userId),
      focusSessions: db
        .prepare(
          `SELECT mode, duration_minutes AS durationMinutes, completed, started_at AS startedAt, ended_at AS endedAt
           FROM focus_sessions WHERE user_id = ?`,
        )
        .all(userId),
    }

    res.setHeader('Content-Disposition', `attachment; filename="taskflow-export-${todayKey()}.json"`)
    res.json(payload)
  }),
)

export default router
