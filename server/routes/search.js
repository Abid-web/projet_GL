import { Router } from 'express'

import { db } from '../db.js'
import { requireAuth } from '../lib/auth.js'
import { asyncHandler } from '../lib/http.js'

const router = Router()
router.use(requireAuth)

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const query = String(req.query.q ?? '').trim()
    if (query.length < 2) return res.json({ query, tasks: [], projects: [] })

    const like = `%${query}%`
    const tasks = db
      .prepare(
        `SELECT t.id, t.title, t.status, t.priority, t.due_date AS dueDate,
                t.project_id AS projectId, p.name AS projectName, p.color AS projectColor
         FROM tasks t LEFT JOIN projects p ON p.id = t.project_id
         WHERE t.user_id = ? AND t.deleted_at IS NULL AND t.archived_at IS NULL
           AND (t.title LIKE ? OR t.description LIKE ? OR t.notes LIKE ?)
         ORDER BY t.updated_at DESC LIMIT 12`,
      )
      .all(req.userId, like, like, like)

    const projects = db
      .prepare(
        `SELECT id, name, color, icon, status FROM projects
         WHERE user_id = ? AND name LIKE ? ORDER BY updated_at DESC LIMIT 8`,
      )
      .all(req.userId, like)

    res.json({ query, tasks, projects })
  }),
)

export default router
