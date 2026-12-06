import { Router } from 'express'

import { db } from '../db.js'
import { requireAuth } from '../lib/auth.js'
import { newId, nowIso, todayKey } from '../lib/core.js'
import { asyncHandler, HttpError, parse } from '../lib/http.js'
import { listProjectTasks } from '../lib/tasks.js'
import { projectCreateSchema, projectUpdateSchema } from '../lib/validate.js'

const router = Router()
router.use(requireAuth)

const PROJECT_SELECT = `
  p.id, p.name, p.description, p.color, p.icon, p.deadline, p.status,
  p.created_at AS createdAt, p.updated_at AS updatedAt,
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.parent_id IS NULL) AS taskCount,
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.parent_id IS NULL AND t.status = 'done') AS doneCount,
  (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.deleted_at IS NULL AND t.parent_id IS NULL
     AND t.status != 'done' AND t.due_date IS NOT NULL AND t.due_date < ?) AS overdueCount
`

const decorate = (row) => ({
  ...row,
  progress: row.taskCount ? Math.round((row.doneCount / row.taskCount) * 100) : 0,
})

const ownedProject = (userId, id) => {
  const row = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(id, userId)
  if (!row) throw new HttpError(404, 'That project is not available.')
  return row
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const includeArchived = req.query.includeArchived === 'true'
    const rows = db
      .prepare(
        `SELECT ${PROJECT_SELECT}
         FROM projects p
         WHERE p.user_id = ? ${includeArchived ? '' : "AND p.status = 'active'"}
         ORDER BY p.created_at DESC`,
      )
      .all(todayKey(), req.userId)

    res.json({ projects: rows.map(decorate), today: todayKey() })
  }),
)

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = parse(projectCreateSchema, req.body)
    const id = newId()
    const timestamp = nowIso()

    db.prepare(
      `INSERT INTO projects (id, user_id, name, description, color, icon, deadline, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      req.userId,
      input.name,
      input.description ?? null,
      input.color ?? 'violet',
      input.icon ?? 'orbit',
      input.deadline ?? null,
      input.status ?? 'active',
      timestamp,
      timestamp,
    )

    const row = db.prepare(`SELECT ${PROJECT_SELECT} FROM projects p WHERE p.id = ?`).get(todayKey(), id)
    res.status(201).json({ project: decorate(row) })
  }),
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    ownedProject(req.userId, req.params.id)
    const row = db
      .prepare(`SELECT ${PROJECT_SELECT} FROM projects p WHERE p.id = ? AND p.user_id = ?`)
      .get(todayKey(), req.params.id, req.userId)
    const tasks = listProjectTasks(req.userId, req.params.id)
    res.json({ project: decorate(row), tasks })
  }),
)

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    ownedProject(req.userId, req.params.id)
    const input = parse(projectUpdateSchema, req.body)
    const map = {
      name: 'name',
      description: 'description',
      color: 'color',
      icon: 'icon',
      deadline: 'deadline',
      status: 'status',
    }
    const sets = []
    const values = []
    for (const [key, column] of Object.entries(map)) {
      if (!(key in input)) continue
      sets.push(`${column} = ?`)
      values.push(input[key] ?? null)
    }
    if (sets.length) {
      sets.push('updated_at = ?')
      values.push(nowIso())
      db.prepare(`UPDATE projects SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
        ...values,
        req.params.id,
        req.userId,
      )
    }
    const row = db
      .prepare(`SELECT ${PROJECT_SELECT} FROM projects p WHERE p.id = ? AND p.user_id = ?`)
      .get(todayKey(), req.params.id, req.userId)
    res.json({ project: decorate(row) })
  }),
)

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    ownedProject(req.userId, req.params.id)
    db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(
      req.params.id,
      req.userId,
    )
    res.json({ ok: true })
  }),
)

export default router
