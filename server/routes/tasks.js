import { Router } from 'express'

import { db } from '../db.js'
import { requireAuth } from '../lib/auth.js'
import { nowIso, todayKey } from '../lib/core.js'
import { asyncHandler, HttpError, parse } from '../lib/http.js'
import {
  attachTags,
  completeTask,
  createTask,
  getTask,
  queryTasks,
} from '../lib/tasks.js'
import { taskCreateSchema, taskUpdateSchema } from '../lib/validate.js'

const router = Router()
router.use(requireAuth)

const FIELD_MAP = {
  title: 'title',
  description: 'description',
  notes: 'notes',
  status: 'status',
  priority: 'priority',
  dueDate: 'due_date',
  dueTime: 'due_time',
  reminderAt: 'reminder_at',
  recurrence: 'recurrence',
  projectId: 'project_id',
  categoryId: 'category_id',
  parentId: 'parent_id',
  sortOrder: 'sort_order',
}

function ownedTask(userId, id) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(id, userId)
  if (!row) throw new HttpError(404, 'That task is not available.')
  return row
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const today = todayKey()
    const {
      scope = 'active',
      view,
      q,
      projectId,
      status,
      priority,
      categoryId,
      tagId,
      parent = 'root',
      from,
      to,
      limit,
    } = req.query

    const where = []
    const params = []

    if (scope === 'trash') where.push('t.deleted_at IS NOT NULL')
    else {
      where.push('t.deleted_at IS NULL')
      if (scope === 'archived') where.push('t.archived_at IS NOT NULL')
      else where.push('t.archived_at IS NULL')
    }

    if (parent === 'root') where.push('t.parent_id IS NULL')
    else if (parent && parent !== 'all') {
      where.push('t.parent_id = ?')
      params.push(parent)
    }

    if (view === 'today') {
      where.push('t.due_date = ?')
      params.push(today)
    } else if (view === 'upcoming') {
      where.push('t.due_date > ?')
      params.push(today)
    } else if (view === 'overdue') {
      where.push("t.due_date < ? AND t.status != 'done'")
      params.push(today)
    } else if (view === 'open') {
      where.push("t.status != 'done'")
    } else if (view === 'completed') {
      where.push("t.status = 'done'")
    }

    if (projectId) {
      where.push('t.project_id = ?')
      params.push(projectId)
    }
    if (status) {
      where.push('t.status = ?')
      params.push(status)
    }
    if (priority) {
      where.push('t.priority = ?')
      params.push(priority)
    }
    if (categoryId) {
      where.push('t.category_id = ?')
      params.push(categoryId)
    }
    if (from) {
      where.push('t.due_date >= ?')
      params.push(from)
    }
    if (to) {
      where.push('t.due_date <= ?')
      params.push(to)
    }
    if (q) {
      where.push('(t.title LIKE ? OR t.description LIKE ? OR t.notes LIKE ?)')
      const like = `%${q}%`
      params.push(like, like, like)
    }
    if (tagId) {
      where.push('EXISTS (SELECT 1 FROM task_tags tt WHERE tt.task_id = t.id AND tt.tag_id = ?)')
      params.push(tagId)
    }

    const tasks = queryTasks(req.userId, {
      where,
      params,
      limit: Math.min(Number(limit) || 400, 600),
    })

    res.json({ tasks, today })
  }),
)

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = parse(taskCreateSchema, req.body)
    const task = createTask(req.userId, input)
    res.status(201).json({ task })
  }),
)

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ task: getTask(req.userId, req.params.id) })
  }),
)

router.patch(
  '/:id',
  asyncHandler(async (req, res) => {
    ownedTask(req.userId, req.params.id)
    const input = parse(taskUpdateSchema, req.body)

    const sets = []
    const values = []
    const timestamp = nowIso()

    for (const [key, column] of Object.entries(FIELD_MAP)) {
      if (!(key in input)) continue
      sets.push(`${column} = ?`)
      values.push(input[key] ?? null)
    }

    if ('status' in input) {
      if (input.status === 'done') {
        sets.push('completed_at = ?', 'completed_on = ?')
        values.push(timestamp, todayKey())
      } else {
        sets.push('completed_at = NULL', 'completed_on = NULL')
      }
    }

    if (input.dueDate === null || input.dueDate === undefined) {
      if ('dueDate' in input && sets.some((entry) => entry.startsWith('due_date'))) {
        // clearing a due date also clears the stale reminder
        sets.push('reminder_at = NULL')
      }
    }

    if (sets.length) {
      sets.push('updated_at = ?')
      values.push(timestamp)
      db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
        ...values,
        req.params.id,
        req.userId,
      )
    }

    if (Array.isArray(input.tagIds)) {
      db.prepare('DELETE FROM task_tags WHERE task_id = ?').run(req.params.id)
      attachTags(req.params.id, req.userId, input.tagIds)
    }

    res.json({ task: getTask(req.userId, req.params.id) })
  }),
)

router.post(
  '/:id/complete',
  asyncHandler(async (req, res) => {
    const done = req.body?.completed !== false
    res.json(completeTask(req.userId, req.params.id, done))
  }),
)

router.post(
  '/:id/archive',
  asyncHandler(async (req, res) => {
    ownedTask(req.userId, req.params.id)
    db.prepare('UPDATE tasks SET archived_at = ?, updated_at = ? WHERE id = ?').run(
      nowIso(),
      nowIso(),
      req.params.id,
    )
    res.json({ task: getTask(req.userId, req.params.id) })
  }),
)

router.post(
  '/:id/unarchive',
  asyncHandler(async (req, res) => {
    ownedTask(req.userId, req.params.id)
    db.prepare('UPDATE tasks SET archived_at = NULL, updated_at = ? WHERE id = ?').run(
      nowIso(),
      req.params.id,
    )
    res.json({ task: getTask(req.userId, req.params.id) })
  }),
)

router.post(
  '/:id/restore',
  asyncHandler(async (req, res) => {
    ownedTask(req.userId, req.params.id)
    db.prepare('UPDATE tasks SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(
      nowIso(),
      req.params.id,
    )
    res.json({ task: getTask(req.userId, req.params.id) })
  }),
)

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    ownedTask(req.userId, req.params.id)
    db.prepare('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?').run(
      nowIso(),
      nowIso(),
      req.params.id,
    )
    res.json({ ok: true })
  }),
)

router.delete(
  '/:id/permanent',
  asyncHandler(async (req, res) => {
    ownedTask(req.userId, req.params.id)
    db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.userId)
    res.json({ ok: true })
  }),
)

router.post(
  '/:id/duplicate',
  asyncHandler(async (req, res) => {
    const task = ownedTask(req.userId, req.params.id)
    const tagIds = db
      .prepare('SELECT tag_id AS id FROM task_tags WHERE task_id = ?')
      .all(task.id)
      .map((tag) => tag.id)
    const copy = createTask(req.userId, {
      title: `${task.title} (copy)`,
      description: task.description,
      notes: task.notes,
      priority: task.priority,
      status: task.status,
      dueDate: task.due_date,
      dueTime: task.due_time,
      recurrence: task.recurrence,
      projectId: task.project_id,
      categoryId: task.category_id,
      tagIds,
    })
    res.status(201).json({ task: copy })
  }),
)

export default router
