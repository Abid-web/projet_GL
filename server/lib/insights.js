import { db } from '../db.js'
import { addDaysToKey, keyToDate, todayKey } from './core.js'

export function activityDates(userId) {
  const rows = db
    .prepare(
      `SELECT DISTINCT day FROM (
         SELECT completed_on AS day FROM tasks WHERE user_id = ? AND completed_on IS NOT NULL
         UNION
         SELECT ended_on AS day FROM focus_sessions WHERE user_id = ? AND mode = 'focus'
       )`,
    )
    .all(userId, userId)
  return rows.map((row) => row.day)
}

export function streakFrom(dates, today = todayKey()) {
  const days = new Set(dates)
  let cursor = today
  if (!days.has(cursor)) {
    cursor = addDaysToKey(today, -1)
    if (!days.has(cursor)) return 0
  }
  let streak = 0
  while (days.has(cursor)) {
    streak += 1
    cursor = addDaysToKey(cursor, -1)
  }
  return streak
}

export function daySeries(days, today = todayKey()) {
  const dates = []
  for (let index = days - 1; index >= 0; index -= 1) dates.push(addDaysToKey(today, -index))
  return dates
}

export function weekStartKey(weekStartsOn, from = new Date()) {
  const date = keyToDate(todayKey(from))
  const diff = (date.getDay() - weekStartsOn + 7) % 7
  date.setDate(date.getDate() - diff)
  return todayKey(date)
}
