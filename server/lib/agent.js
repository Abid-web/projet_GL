import { db } from '../db.js'
import { addDaysToKey, newId, nowIso, todayKey } from './core.js'
import { HttpError } from './http.js'
import { activityDates, streakFrom } from './insights.js'
import { completeTask, createTask, getTask, queryTasks } from './tasks.js'

const DEFAULT_BASE_URL = 'https://freebuff.com/api/v1/paid'
const DEFAULT_MODEL = 'gpt-4o-mini'
const GEMINI_OPENAI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai'
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash'
const DEFAULT_ZAI_MODEL = 'glm-4.6'
const MAX_TOOL_ROUNDS = 4
const MAX_MESSAGE = 2000

const PRIORITIES = ['low', 'medium', 'high', 'urgent']
const STATUSES = ['todo', 'in_progress', 'done']
const RECURRENCES = ['none', 'daily', 'weekdays', 'weekly', 'monthly']

function configuredProviders() {
  const list = []

  if (process.env.OPENAI_API_KEY) {
    list.push({
      id: 'openai',
      key: process.env.OPENAI_API_KEY,
      baseUrl: (process.env.OPENAI_BASE_URL ?? DEFAULT_BASE_URL).replace(/\/+$/, ''),
      model: process.env.OPENAI_MODEL ?? process.env.AGENT_MODEL ?? DEFAULT_MODEL,
    })
  }

  const geminiKey = process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY
  if (geminiKey) {
    list.push({
      id: 'gemini',
      key: geminiKey,
      baseUrl: (process.env.GEMINI_BASE_URL ?? GEMINI_OPENAI_BASE_URL).replace(/\/+$/, ''),
      model: process.env.GEMINI_MODEL ?? process.env.AGENT_MODEL ?? DEFAULT_GEMINI_MODEL,
    })
  }

  if (process.env.ZAI_API_KEY && process.env.ZAI_API_BASE) {
    list.push({
      id: 'zai',
      key: process.env.ZAI_API_KEY,
      baseUrl: process.env.ZAI_API_BASE.replace(/\/+$/, ''),
      model: process.env.ZAI_MODEL ?? process.env.AGENT_MODEL ?? DEFAULT_ZAI_MODEL,
    })
  }

  return list
}

function activeProvider() {
  const list = configuredProviders()
  if (!list.length) return null
  const wanted = (process.env.AGENT_PROVIDER ?? '').trim().toLowerCase()
  return list.find((entry) => entry.id === wanted) ?? list[0]
}

export function agentStatus() {
  const provider = activeProvider()
  return {
    configured: Boolean(provider),
    provider: provider?.id ?? null,
    model: provider?.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL,
  }
}

/* ------------------------------------------------------------------ prompts */

function systemPrompt(userId) {
  const user = db.prepare('SELECT name FROM users WHERE id = ?').get(userId)
  const prefs = db
    .prepare('SELECT timezone, language FROM user_preferences WHERE user_id = ?')
    .get(userId)

  return [
    'You are Orbit, the assistant built into TaskFlow, a task, project and focus workspace.',
    `Today is ${todayKey()} and the person you help is ${user?.name ?? 'the user'} (timezone ${prefs?.timezone ?? 'Europe/Paris'}).`,
    '',
    'Rules:',
    '- Read before you speak: use the tools to look at real tasks, projects and numbers. Never invent a task, a date or a statistic. If you have not read it, say you are checking.',
    '- Tools are already scoped to the signed-in person. You can create, update and complete tasks. You cannot delete anything.',
    '- Do not ask for permission for ordinary changes the person just asked for. Do the smallest useful action, then say what changed.',
    '- Answer in the language the person writes in (French or English).',
    '- Be brief and concrete: one short paragraph, then at most five bullet lines starting with "- ". No headings, no tables, no emoji.',
    '- If a date is ambiguous, ask one short question instead of guessing a far-away date.',
  ].join('\n')
}

/* -------------------------------------------------------------------- tools */

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_workspace_overview',
      description:
        "Read the person's real workload: total/open/completed tasks, overdue and due-today counts, focus minutes over the last 7 days and the current streak.",
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_tasks',
      description:
        'List real tasks. Always use this before naming existing tasks, so nothing is invented.',
      parameters: {
        type: 'object',
        properties: {
          scope: {
            type: 'string',
            enum: ['today', 'overdue', 'upcoming', 'open', 'completed', 'all'],
            description: 'Which slice of tasks to read. Defaults to open.',
          },
          projectId: { type: 'string', description: 'Only tasks belonging to this project id.' },
          priority: { type: 'string', enum: PRIORITIES },
          limit: { type: 'integer', minimum: 1, maximum: 40 },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_task',
      description: "Create one task in the person's workspace.",
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Short, action-oriented task title.' },
          description: { type: 'string' },
          priority: { type: 'string', enum: PRIORITIES },
          dueDate: {
            type: 'string',
            description: 'A date as YYYY-MM-DD, or "today", "tomorrow", "next week".',
          },
          projectId: { type: 'string' },
          recurrence: { type: 'string', enum: RECURRENCES },
        },
        required: ['title'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_task',
      description: 'Change the status, priority or due date of an existing task.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          status: { type: 'string', enum: STATUSES },
          priority: { type: 'string', enum: PRIORITIES },
          dueDate: { type: 'string', description: 'YYYY-MM-DD, "today", "tomorrow" or "next week".' },
        },
        required: ['taskId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'complete_task',
      description:
        'Mark a task done (recurring tasks spawn their next occurrence), or reopen it.',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          completed: { type: 'boolean', description: 'Defaults to true.' },
        },
        required: ['taskId'],
        additionalProperties: false,
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_projects',
      description: "List the person's active projects with their ids, so tasks can be filed properly.",
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
]

/* ------------------------------------------------------------------ helpers */

function parseDate(value) {
  if (value === undefined || value === null || value === '') return { date: null }
  const text = String(value).trim().toLowerCase()
  const today = todayKey()
  if (text === 'today' || text === "aujourd'hui") return { date: today }
  if (text === 'tomorrow' || text === 'demain') return { date: addDaysToKey(today, 1) }
  if (text === 'next week' || text === 'la semaine prochaine') return { date: addDaysToKey(today, 7) }
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { date: text }
  return { error: 'Use YYYY-MM-DD, "today", "tomorrow" or "next week" for a date.' }
}

function ownedProjectId(userId, projectId) {
  if (!projectId) return null
  const row = db
    .prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?')
    .get(String(projectId), userId)
  return row?.id ?? null
}

const pick = (task) => ({
  id: task.id,
  title: task.title,
  status: task.status,
  priority: task.priority,
  dueDate: task.dueDate ?? null,
  recurrence: task.recurrence,
  project: task.project?.name ?? null,
})

function overview(userId) {
  const today = todayKey()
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

  const focus = db
    .prepare(
      `SELECT COALESCE(SUM(duration_minutes), 0) AS minutes, COUNT(*) AS sessions
       FROM focus_sessions
       WHERE user_id = ? AND mode = 'focus' AND completed = 1 AND ended_on >= ?`,
    )
    .get(userId, addDaysToKey(today, -6))

  const projects = db
    .prepare(
      "SELECT COUNT(*) AS value FROM projects WHERE user_id = ? AND status = 'active'",
    )
    .get(userId)

  const total = Number(totals?.total ?? 0)
  const completed = Number(totals?.completed ?? 0)

  return {
    today,
    tasks: {
      total,
      open: total - completed,
      completed,
      overdue: Number(totals?.overdue ?? 0),
      dueToday: Number(totals?.dueToday ?? 0),
    },
    focusLast7Days: {
      minutes: Number(focus?.minutes ?? 0),
      sessions: Number(focus?.sessions ?? 0),
    },
    streak: streakFrom(activityDates(userId), today),
    activeProjects: Number(projects?.value ?? 0),
  }
}

function listTasks(userId, args) {
  const today = todayKey()
  const scope = args.scope ?? 'open'
  const where = []
  const params = []

  if (scope === 'today') {
    where.push('t.due_date = ?')
    params.push(today)
  } else if (scope === 'overdue') {
    where.push("t.due_date < ? AND t.status != 'done'")
    params.push(today)
  } else if (scope === 'upcoming') {
    where.push("t.due_date > ? AND t.status != 'done'")
    params.push(today)
  } else if (scope === 'open') {
    where.push("t.status != 'done'")
  } else if (scope === 'completed') {
    where.push("t.status = 'done'")
  }

  if (args.projectId) {
    where.push('t.project_id = ?')
    params.push(String(args.projectId))
  }
  if (PRIORITIES.includes(args.priority)) {
    where.push('t.priority = ?')
    params.push(args.priority)
  }

  const limit = Math.min(Math.max(Number(args.limit) || 12, 1), 40)
  const tasks = queryTasks(userId, { where, params, limit })

  return {
    today,
    scope,
    count: tasks.length,
    tasks: tasks.map((task) => ({
      ...pick(task),
      dueTime: task.dueTime ?? null,
      subtasks: task.subtasks,
    })),
  }
}

function createTaskTool(userId, args) {
  const title = String(args.title ?? '').trim()
  if (!title) return { error: 'A task needs a title.' }

  const parsed = parseDate(args.dueDate)
  if (parsed.error) return { error: parsed.error }

  const task = createTask(userId, {
    title: title.slice(0, 200),
    description: args.description ? String(args.description).slice(0, 2000) : undefined,
    priority: PRIORITIES.includes(args.priority) ? args.priority : 'medium',
    dueDate: parsed.date,
    recurrence: RECURRENCES.includes(args.recurrence) ? args.recurrence : 'none',
    projectId: ownedProjectId(userId, args.projectId),
  })

  return { created: pick(task) }
}

function updateTaskTool(userId, args) {
  const taskId = String(args.taskId ?? '')
  const row = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(taskId, userId)
  if (!row) return { error: 'No task with that id. Use list_tasks first.' }

  if (args.status === 'done') {
    const result = completeTask(userId, taskId, true)
    return {
      updated: pick(result.task),
      spawnedNextOccurrence: result.nextTask ? pick(result.nextTask) : null,
    }
  }

  const sets = []
  const values = []

  if (STATUSES.includes(args.status)) {
    sets.push('status = ?', 'completed_at = NULL', 'completed_on = NULL')
    values.push(args.status)
  }
  if (PRIORITIES.includes(args.priority)) {
    sets.push('priority = ?')
    values.push(args.priority)
  }
  if (args.dueDate !== undefined) {
    const parsed = parseDate(args.dueDate)
    if (parsed.error) return { error: parsed.error }
    sets.push('due_date = ?')
    values.push(parsed.date)
    if (!parsed.date) sets.push('reminder_at = NULL')
  }

  if (!sets.length) return { error: 'Nothing to change: pass status, priority or dueDate.' }

  sets.push('updated_at = ?')
  values.push(nowIso())

  db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`).run(
    ...values,
    taskId,
    userId,
  )

  return { updated: pick(getTask(userId, taskId)) }
}

function completeTaskTool(userId, args) {
  const taskId = String(args.taskId ?? '')
  const done = args.completed !== false
  const result = completeTask(userId, taskId, done)
  return {
    task: pick(result.task),
    spawnedNextOccurrence: result.nextTask ? pick(result.nextTask) : null,
  }
}

function listProjects(userId) {
  return {
    projects: db
      .prepare(
        `SELECT id, name, deadline, status FROM projects
         WHERE user_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 30`,
      )
      .all(userId),
  }
}

function executeTool(userId, name, args) {
  try {
    if (name === 'get_workspace_overview') return { result: overview(userId), action: null }
    if (name === 'list_tasks') return { result: listTasks(userId, args), action: null }
    if (name === 'list_projects') return { result: listProjects(userId), action: null }
    if (name === 'create_task') {
      const outcome = createTaskTool(userId, args)
      return {
        result: outcome,
        action: outcome.created ? `Created “${outcome.created.title}”` : null,
      }
    }
    if (name === 'update_task') {
      const outcome = updateTaskTool(userId, args)
      return {
        result: outcome,
        action: outcome.updated ? `Updated “${outcome.updated.title}”` : null,
      }
    }
    if (name === 'complete_task') {
      const outcome = completeTaskTool(userId, args)
      return {
        result: outcome,
        action: args.completed === false
          ? `Reopened “${outcome.task.title}”`
          : `Completed “${outcome.task.title}”`,
      }
    }
    return { result: { error: `Unknown tool: ${name}` }, action: null }
  } catch (error) {
    return { result: { error: error?.message ?? 'That action failed.' }, action: null }
  }
}

/* ------------------------------------------------------------- provider call */

async function callModel(provider, messages, withTools) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45_000)
  let response

  try {
    response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.key}`,
      },
      body: JSON.stringify({
        model: provider.model,
        messages,
        ...(withTools ? { tools: TOOLS } : {}),
      }),
    })
  } catch (error) {
    throw new HttpError(
      502,
      error?.name === 'AbortError'
        ? 'The AI provider took too long to answer. Try again.'
        : 'The AI provider could not be reached.',
      { code: 'agent_provider_error' },
    )
  } finally {
    clearTimeout(timer)
  }

  const raw = await response.text()

  if (!response.ok) {
    let providerMessage = ''
    try {
      const parsed = JSON.parse(raw)
      providerMessage = parsed?.error?.message ?? parsed?.message ?? ''
    } catch {
      providerMessage = ''
    }

    const modelVar =
      provider.id === 'gemini'
        ? 'GEMINI_MODEL'
        : provider.id === 'zai'
          ? 'ZAI_MODEL'
          : 'OPENAI_MODEL'

    const hint = [400, 404, 422].includes(response.status)
      ? ` Check that ${modelVar} (currently ${provider.model}) is enabled for this key.`
      : ''

    throw new HttpError(
      502,
      `The AI provider refused the request (${response.status}). ${providerMessage}${hint}`.trim(),
      { code: 'agent_provider_error', status: response.status, providerMessage },
    )
  }

  let data
  try {
    data = JSON.parse(raw)
  } catch {
    throw new HttpError(502, 'The AI provider sent an answer we could not read.', {
      code: 'agent_provider_error',
    })
  }

  const message = data?.choices?.[0]?.message
  if (!message) {
    throw new HttpError(502, 'The AI provider sent an empty answer.', {
      code: 'agent_provider_error',
    })
  }
  return message
}

/* ------------------------------------------------------------------ threads */

const THREAD_COLUMNS = 'id, title, created_at AS createdAt, updated_at AS updatedAt'

export function listThreads(userId) {
  return db
    .prepare(
      `SELECT ${THREAD_COLUMNS}, (
         SELECT content FROM agent_messages m
         WHERE m.thread_id = agent_threads.id AND m.role = 'assistant'
         ORDER BY m.rowid DESC LIMIT 1
       ) AS preview
       FROM agent_threads WHERE user_id = ? ORDER BY updated_at DESC LIMIT 40`,
    )
    .all(userId)
}

export function createThread(userId, title = 'New conversation') {
  const id = newId()
  const timestamp = nowIso()
  db.prepare(
    'INSERT INTO agent_threads (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(id, userId, title.slice(0, 80) || 'New conversation', timestamp, timestamp)
  return getThreadRow(userId, id)
}

function getThreadRow(userId, id) {
  const row = db
    .prepare(`SELECT ${THREAD_COLUMNS} FROM agent_threads WHERE id = ? AND user_id = ?`)
    .get(id, userId)
  if (!row) throw new HttpError(404, 'That conversation is not available.')
  return row
}

export function deleteThread(userId, id) {
  getThreadRow(userId, id)
  db.prepare('DELETE FROM agent_threads WHERE id = ? AND user_id = ?').run(id, userId)
  return { ok: true }
}

function insertMessage(threadId, userId, role, content, actions = [], tool = null) {
  db.prepare(
    `INSERT INTO agent_messages (id, thread_id, user_id, role, content, tool, actions, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    newId(),
    threadId,
    userId,
    role,
    String(content ?? ''),
    tool,
    JSON.stringify(actions),
    nowIso(),
  )
}

function readMessages(threadId) {
  return db
    .prepare(
      `SELECT id, role, content, actions, created_at AS createdAt
       FROM agent_messages WHERE thread_id = ? AND role != 'tool' ORDER BY rowid ASC`,
    )
    .all(threadId)
    .map((row) => {
      let actions = []
      try {
        actions = JSON.parse(row.actions ?? '[]')
      } catch {
        actions = []
      }
      return { ...row, actions: Array.isArray(actions) ? actions : [] }
    })
}

export function readThread(userId, id) {
  const thread = getThreadRow(userId, id)
  return { thread, messages: readMessages(id) }
}

export async function sendMessage({ userId, threadId, content }) {
  const provider = activeProvider()

  if (!provider) {
    throw new HttpError(
      503,
      'The agent is not connected yet. Add an API key to use it.',
      { code: 'agent_not_configured' },
    )
  }

  const text = String(content ?? '').trim()
  if (!text) throw new HttpError(422, 'Write a message for the agent first.')
  if (text.length > MAX_MESSAGE) {
    throw new HttpError(422, `Keep messages under ${MAX_MESSAGE} characters.`)
  }

  const thread = threadId ? getThreadRow(userId, threadId) : createThread(userId, text.slice(0, 60))
  insertMessage(thread.id, userId, 'user', text)

  const history = db
    .prepare(
      `SELECT role, content FROM agent_messages
       WHERE thread_id = ? AND role IN ('user', 'assistant') AND content != ''
       ORDER BY rowid DESC LIMIT 16`,
    )
    .all(thread.id)
    .reverse()

  const messages = [
    { role: 'system', content: systemPrompt(userId) },
    ...history.map((row) => ({ role: row.role, content: row.content })),
  ]

  const actions = []
  let reply = ''

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
    const withTools = round < MAX_TOOL_ROUNDS
    const message = await callModel(provider, messages, withTools)
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []

    if (!withTools || !calls.length) {
      reply = String(message.content ?? '').trim()
      break
    }

    // Keep the provider's tool calls untouched: Gemini, for example, expects its
    // thought signatures to be sent back on the next round.
    messages.push({ role: 'assistant', content: message.content ?? null, tool_calls: calls })

    for (const call of calls) {
      const name = call.function?.name ?? 'unknown'
      let args = {}
      try {
        args = JSON.parse(call.function?.arguments ?? '{}') ?? {}
      } catch {
        args = {}
      }

      const outcome = executeTool(userId, name, args)
      if (outcome.action) actions.push(outcome.action)
      insertMessage(thread.id, userId, 'tool', outcome.action ?? name, [], name)

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(outcome.result ?? {}).slice(0, 6000),
      })
    }
  }

  if (!reply) {
    reply = actions.length
      ? 'Done — that is reflected in your workspace now.'
      : 'I could not answer that. Try rephrasing it in a shorter sentence.'
  }

  insertMessage(thread.id, userId, 'assistant', reply, actions)

  db.prepare('UPDATE agent_threads SET updated_at = ? WHERE id = ?').run(nowIso(), thread.id)

  return { thread: getThreadRow(userId, thread.id), messages: readMessages(thread.id) }
}
