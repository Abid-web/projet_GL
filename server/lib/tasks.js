import { db } from '../db.js'
import { HttpError } from './http.js'
import { addDaysToKey, addMonthsToKey, keyToDate, newId, nowIso, todayKey } from './core.js'

export const TASK_SELECT = `
  t.id, t.project_id AS projectId, t.category_id AS categoryId, t.parent_id AS parentId,
  t.title, t.description, t.notes, t.status, t.priority,
  t.due_date AS dueDate, t.due_time AS dueTime, t.reminder_at AS reminderAt,
  t.recurrence, t.completed_at AS completedAt, t.completed_on AS completedOn,
  t.archived_at AS archivedAt, t.deleted_at AS deletedAt, t.sort_order AS sortOrder,
  t.created_on AS createdOn, t.created_at AS createdAt, t.updated_at AS updatedAt,
  p.name AS projectName, p.color AS projectColor, p.icon AS projectIcon
`

export const TASK_FROM = 'FROM tasks t LEFT JOIN projects p ON p.id = t.project_id'

const countBy = (rows, key) => {
  const map = new Map()
  for (const row of rows) {
    if (!map.has(row[key])) map.set(row[key], row)
  }
  return map
}

export function mapTaskRows(rows, userId) {
  if (!rows.length) return []

  const ids = rows.map((row) => row.id)
  const placeholders = ids.map(() => '?').join(', ')

  const tagsByTask = new Map()
  const tagRows = db
    .prepare(
      `SELECT tt.task_id AS taskId, g.id, g.name
       FROM task_tags tt JOIN tags g ON g.id = tt.tag_id
       WHERE tt.task_id IN (${placeholders})`,
    )
    .all(...ids)
  for (const tag of tagRows) {
    if (!tagsByTask.has(tag.taskId)) tagsByTask.set(tag.taskId, [])
    tagsByTask.get(tag.taskId).push({ id: tag.id, name: tag.name })
  }

  const subtaskRows = db
    .prepare(
      `SELECT parent_id AS parentId, COUNT(*) AS total,
              SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done
       FROM tasks
       WHERE user_id = ? AND parent_id IN (${placeholders}) AND deleted_at IS NULL
       GROUP BY parent_id`,
    )
    .all(userId, ...ids)
  const subtasksByTask = countBy(subtaskRows, 'parentId')

  return rows.map((row) => ({
    id: row.id,
    projectId: row.projectId,
    categoryId: row.categoryId,
    parentId: row.parentId,
    title: row.title,
    description: row.description,
    notes: row.notes,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate,
    dueTime: row.dueTime,
    reminderAt: row.reminderAt,
    recurrence: row.recurrence,
    completedAt: row.completedAt,
    archivedAt: row.archivedAt,
    deletedAt: row.deletedAt,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    tags: tagsByTask.get(row.id) ?? [],
    subtasks: {
      total: Number(subtasksByTask.get(row.id)?.total ?? 0),
      done: Number(subtasksByTask.get(row.id)?.done ?? 0),
    },
    project: row.projectId
      ? {
          id: row.projectId,
          name: row.projectName,
          color: row.projectColor,
          icon: row.projectIcon,
        }
      : null,
  }))
}

export function queryTasks(userId, { where = [], params = [], order, limit = 400 } = {}) {
  const clauses = ['t.user_id = ?', ...where]
  const statement = db.prepare(
    `SELECT ${TASK_SELECT} ${TASK_FROM}
     WHERE ${clauses.join(' AND ')}
     ORDER BY ${order ?? `CASE WHEN t.status = 'done' THEN 1 ELSE 0 END,
       CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END,
       t.due_date ASC, t.due_time ASC, t.sort_order ASC, t.created_at DESC`}
     LIMIT ?`,
  )
  return mapTaskRows(statement.all(userId, ...params, limit), userId)
}

export function getTask(userId, id) {
  const row = db
    .prepare(`SELECT ${TASK_SELECT} ${TASK_FROM} WHERE t.id = ? AND t.user_id = ?`)
    .get(id, userId)
  if (!row) throw new HttpError(404, 'That task is not available.')

  const [task] = mapTaskRows([row], userId)
  const children = mapTaskRows(
    db
      .prepare(
        `SELECT ${TASK_SELECT} ${TASK_FROM}
         WHERE t.parent_id = ? AND t.user_id = ? AND t.deleted_at IS NULL
         ORDER BY t.sort_order ASC, t.created_at ASC`,
      )
      .all(id, userId),
    userId,
  )

  return { ...task, children, subtasks: { total: children.length, done: children.filter((child) => child.status === 'done').length } }
}

export function attachTags(taskId, userId, tagIds = []) {
  if (!tagIds.length) return
  const owns = db.prepare('SELECT 1 AS ok FROM tags WHERE id = ? AND user_id = ?')
  const insert = db.prepare('INSERT OR IGNORE INTO task_tags (task_id, tag_id) VALUES (?, ?)')
  for (const tagId of tagIds) {
    if (owns.get(tagId, userId)) insert.run(taskId, tagId)
  }
}

export function createTask(userId, input) {
  const id = newId()
  const createdAt = nowIso()
  const status = input.status ?? 'todo'
  const completedAt = status === 'done' ? createdAt : null
  const completedOn = status === 'done' ? todayKey() : null
  const orderRow = db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) AS value FROM tasks WHERE user_id = ?')
    .get(userId)

  db.transaction(() => {
    db.prepare(
      `INSERT INTO tasks (id, user_id, project_id, category_id, parent_id, title, description, notes,
        status, priority, due_date, due_time, reminder_at, recurrence, completed_at, completed_on,
        created_on, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      userId,
      input.projectId ?? null,
      input.categoryId ?? null,
      input.parentId ?? null,
      input.title,
      input.description ?? null,
      input.notes ?? null,
      status,
      input.priority ?? 'medium',
      input.dueDate ?? null,
      input.dueTime ?? null,
      input.reminderAt ?? null,
      input.recurrence ?? 'none',
      completedAt,
      completedOn,
      todayKey(),
      Number(orderRow?.value ?? 0) + 1,
      createdAt,
      createdAt,
    )
    attachTags(id, userId, input.tagIds ?? [])
    if (input.projectId) {
      db.prepare('UPDATE projects SET updated_at = ? WHERE id = ? AND user_id = ?').run(
        createdAt,
        input.projectId,
        userId,
      )
    }
  })()

  return getTask(userId, id)
}

function nextOccurrence(key, recurrence) {
  const base = key ?? todayKey()
  if (recurrence === 'daily') return addDaysToKey(base, 1)
  if (recurrence === 'weekly') return addDaysToKey(base, 7)
  if (recurrence === 'monthly') return addMonthsToKey(base, 1)
  if (recurrence === 'weekdays') {
    let next = addDaysToKey(base, 1)
    while ([0, 6].includes(keyToDate(next).getDay())) next = addDaysToKey(next, 1)
    return next
  }
  return base
}

export function completeTask(userId, id, done) {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(id, userId)
  if (!row) throw new HttpError(404, 'That task is not available.')

  const timestamp = nowIso()
  let nextTask = null

  if (done) {
    db.prepare(
      'UPDATE tasks SET status = ?, completed_at = ?, completed_on = ?, updated_at = ? WHERE id = ?',
    ).run('done', timestamp, todayKey(), timestamp, id)

    if (row.recurrence !== 'none' && !row.parent_id) {
      const nextDue = nextOccurrence(row.due_date, row.recurrence)
      const tagIds = db
        .prepare('SELECT tag_id AS id FROM task_tags WHERE task_id = ?')
        .all(id)
        .map((tag) => tag.id)
      nextTask = createTask(userId, {
        title: row.title,
        description: row.description,
        notes: row.notes,
        priority: row.priority,
        status: 'todo',
        dueDate: nextDue,
        dueTime: row.due_time,
        recurrence: row.recurrence,
        projectId: row.project_id,
        categoryId: row.category_id,
        tagIds,
      })
    }
  } else {
    db.prepare(
      `UPDATE tasks SET status = 'todo', completed_at = NULL, completed_on = NULL, updated_at = ? WHERE id = ?`,
    ).run(timestamp, id)
  }

  return { task: getTask(userId, id), nextTask }
}

export function listProjectTasks(userId, projectId, limit = 300) {
  return queryTasks(userId, {
    where: ['t.project_id = ?', 't.deleted_at IS NULL', 't.archived_at IS NULL', 't.parent_id IS NULL'],
    params: [projectId],
    limit,
  })
}
