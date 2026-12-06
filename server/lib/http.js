export class HttpError extends Error {
  constructor(status, message, details) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.details = details
  }
}

export const asyncHandler = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next)

export function parse(schema, data) {
  const result = schema.safeParse(data ?? {})
  if (result.success) return result.data
  const issue = result.error.issues[0]
  throw new HttpError(
    422,
    issue?.message ?? 'That input does not look right.',
    result.error.issues.map((entry) => ({
      path: entry.path.join('.'),
      message: entry.message,
    })),
  )
}
