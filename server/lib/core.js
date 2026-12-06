import crypto from 'node:crypto'

export const newId = () => crypto.randomUUID()

export const nowIso = () => new Date().toISOString()

export const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex')

export const randomToken = () => crypto.randomBytes(32).toString('hex')

const pad = (value) => String(value).padStart(2, '0')

export function todayKey(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export function keyToDate(key) {
  const [year, month, day] = key.split('-').map(Number)
  return new Date(year, month - 1, day)
}

export function addDaysToKey(key, days) {
  const date = keyToDate(key)
  date.setDate(date.getDate() + days)
  return todayKey(date)
}

export function addMonthsToKey(key, months) {
  const date = keyToDate(key)
  const day = date.getDate()
  date.setDate(1)
  date.setMonth(date.getMonth() + months)
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  date.setDate(Math.min(day, lastDay))
  return todayKey(date)
}
