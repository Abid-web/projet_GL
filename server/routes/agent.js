import { Router } from 'express'

import { requireAuth } from '../lib/auth.js'
import {
  agentStatus,
  createThread,
  deleteThread,
  listThreads,
  readThread,
  sendMessage,
} from '../lib/agent.js'
import { asyncHandler } from '../lib/http.js'

const router = Router()
router.use(requireAuth)

router.get('/status', (req, res) => res.json(agentStatus()))

router.get('/threads', (req, res) => res.json({ threads: listThreads(req.userId) }))

router.post(
  '/threads',
  asyncHandler(async (req, res) => {
    res.status(201).json({ thread: createThread(req.userId) })
  }),
)

router.get(
  '/threads/:id',
  asyncHandler(async (req, res) => {
    res.json(readThread(req.userId, req.params.id))
  }),
)

router.delete(
  '/threads/:id',
  asyncHandler(async (req, res) => {
    res.json(deleteThread(req.userId, req.params.id))
  }),
)

router.post(
  '/messages',
  asyncHandler(async (req, res) => {
    const data = await sendMessage({
      userId: req.userId,
      threadId: req.body?.threadId ?? null,
      content: req.body?.content,
    })
    res.json(data)
  }),
)

export default router
