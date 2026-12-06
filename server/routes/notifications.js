import { Router } from 'express'

import { db } from '../db.js'
import { requireAuth } from '../lib/auth.js'
import { nowIso } from '../lib/core.js'
import { asyncHandler } from '../lib/http.js'
import { listNotifications } from '../lib/notifications.js'

const router = Router()
router.use(requireAuth)

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(listNotifications(req.userId))
  }),
)

router.patch(
  '/:id/read',
  asyncHandler(async (req, res) => {
    db.prepare(
      'UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?',
    ).run(nowIso(), req.params.id, req.userId)
    res.json(listNotifications(req.userId))
  }),
)

router.post(
  '/read-all',
  asyncHandler(async (req, res) => {
    db.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').run(
      nowIso(),
      req.userId,
    )
    res.json(listNotifications(req.userId))
  }),
)

router.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    db.prepare('DELETE FROM notifications WHERE id = ? AND user_id = ?').run(
      req.params.id,
      req.userId,
    )
    res.json(listNotifications(req.userId))
  }),
)

export default router
