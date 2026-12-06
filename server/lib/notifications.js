import { db } from '../db.js'
import { newId, nowIso, addDaysToKey, todayKey } from './core.js'

/**
 * Materialises the notifications a user should see (due soon, overdue, reminders,
 * project deadlines). Inserts are idempotent through the per-user dedupe key so a
 * repeated visit never duplicates a notification.
 */
export function syncNotifications(userId) {
  const today = todayKey()
  const timestamp = nowIso()
  const insert = db.prepare(
    `INSERT OR IGNORE INTO notifications
       (id, user_id, type, title, body, task_id, project_id, dedupe_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )

  const tasks = db
    .prepare(
      `SELECT id, title, due_date AS dueDate, reminder_at AS reminderAt
       FROM tasks
       WHERE user_id = ? AND deleted_at IS NULL AND archived_at IS NULL
         AND status != 'done' AND parent_id IS NULL
         AND (due_date IS NOT NULL OR reminder_at IS NOT NULL)`,
    )
    .all(userId)

  for (const task of tasks) {
    if (task.dueDate === today) {
      insert.run(
        newId(),
        userId,
        'due_soon',
        'Due today',
        task.title,
        task.id,
        null,
        `due:${task.id}:${today}`,
        timestamp,
      )
    }
    if (task.dueDate && task.dueDate < today) {
      insert.run(
        newId(),
        userId,
        'overdue',
        'Task overdue',
        `${task.title} · was due ${task.dueDate}`,
        task.id,
        null,
        `overdue:${task.id}:${task.dueDate}`,
        timestamp,
      )
    }
    if (task.reminderAt && task.reminderAt <= timestamp) {
      insert.run(
        newId(),
        userId,
        'reminder',
        'Reminder',
        task.title,
        task.id,
        null,
        `reminder:${task.id}:${task.reminderAt}`,
        timestamp,
      )
    }
  }

  const horizon = addDaysToKey(today, 3)
  const projects = db
    .prepare(
      `SELECT id, name, deadline FROM projects
       WHERE user_id = ? AND status = 'active' AND deadline IS NOT NULL
         AND deadline >= ? AND deadline <= ?`,
    )
    .all(userId, today, horizon)

  for (const project of projects) {
    insert.run(
      newId(),
      userId,
      'project_deadline',
      'Project deadline approaching',
      `${project.name} lands on ${project.deadline}`,
      null,
      project.id,
      `project:${project.id}:${project.deadline}`,
      timestamp,
    )
  }
}

export function listNotifications(userId, limit = 60) {
  syncNotifications(userId)
  const rows = db
    .prepare(
      `SELECT n.id, n.type, n.title, n.body, n.task_id AS taskId, n.project_id AS projectId,
              n.read_at AS readAt, n.created_at AS createdAt
       FROM notifications n
       WHERE n.user_id = ?
       ORDER BY n.read_at IS NOT NULL, n.created_at DESC
       LIMIT ?`,
    )
    .all(userId, limit)

  const unread = db
    .prepare('SELECT COUNT(*) AS value FROM notifications WHERE user_id = ? AND read_at IS NULL')
    .get(userId)

  return {
    notifications: rows,
    unread: Number(unread?.value ?? 0),
  }
}
