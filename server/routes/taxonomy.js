import { Router } from 'express'

import { db } from '../db.js'
import { requireAuth } from '../lib/auth.js'
import { newId, nowIso } from '../lib/core.js'
import { asyncHandler, HttpError, parse } from '../lib/http.js'
import { categorySchema, tagSchema } from '../lib/validate.js'

const router = Router()
router.use(requireAuth)

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const categories = db
      .prepare(
        `SELECT c.id, c.name, c.color,
                (SELECT COUNT(*) FROM tasks t WHERE t.category_id = c.id AND t.deleted_at IS NULL) AS taskCount
         FROM categories c WHERE c.user_id = ? ORDER BY c.created_at ASC`,
      )
      .all(req.userId)

    const tags = db
      .prepare(
        `SELECT g.id, g.name,
                (SELECT COUNT(*) FROM task_tags tt JOIN tasks t ON t.id = tt.task_id
                  WHERE tt.tag_id = g.id AND t.deleted_at IS NULL) AS taskCount
         FROM tags g WHERE g.user_id = ? ORDER BY g.name COLLATE NOCASE ASC`,
      )
      .all(req.userId)

    res.json({ categories, tags })
  }),
)

router.post(
  '/categories',
  asyncHandler(async (req, res) => {
    const input = parse(categorySchema, req.body)
    const id = newId()
    db.prepare(
      'INSERT INTO categories (id, user_id, name, color, created_at) VALUES (?, ?, ?, ?, ?)',
    ).run(id, req.userId, input.name, input.color ?? 'violet', nowIso())
    res.status(201).json({ category: { id, name: input.name, color: input.color ?? 'violet', taskCount: 0 } })
  }),
)

router.patch(
  '/categories/:id',
  asyncHandler(async (req, res) => {
    const input = parse(categorySchema.partial(), req.body)
    const owned = db
      .prepare('SELECT id FROM categories WHERE id = ? AND user_id = ?')
      .get(req.params.id, req.userId)
    if (!owned) throw new HttpError(404, 'That category is not available.')
    if (input.name) {
      db.prepare('UPDATE categories SET name = ? WHERE id = ?').run(input.name, req.params.id)
    }
    if (input.color) {
      db.prepare('UPDATE categories SET color = ? WHERE id = ?').run(input.color, req.params.id)
    }
    const category = db
      .prepare('SELECT id, name, color FROM categories WHERE id = ?')
      .get(req.params.id)
    res.json({ category })
  }),
)

router.delete(
  '/categories/:id',
  asyncHandler(async (req, res) => {
    db.prepare('DELETE FROM categories WHERE id = ? AND user_id = ?').run(
      req.params.id,
      req.userId,
    )
    res.json({ ok: true })
  }),
)

router.post(
  '/tags',
  asyncHandler(async (req, res) => {
    const input = parse(tagSchema, req.body)
    const normalized = input.name.toLowerCase()
    const existing = db
      .prepare('SELECT id, name FROM tags WHERE user_id = ? AND lower(name) = ?')
      .get(req.userId, normalized)
    if (existing) return res.json({ tag: { ...existing, taskCount: 0 } })

    const id = newId()
    db.prepare('INSERT INTO tags (id, user_id, name, created_at) VALUES (?, ?, ?, ?)').run(
      id,
      req.userId,
      input.name,
      nowIso(),
    )
    res.status(201).json({ tag: { id, name: input.name, taskCount: 0 } })
  }),
)

router.delete(
  '/tags/:id',
  asyncHandler(async (req, res) => {
    db.prepare('DELETE FROM tags WHERE id = ? AND user_id = ?').run(req.params.id, req.userId)
    res.json({ ok: true })
  }),
)

export default router
