import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))

try {
  process.loadEnvFile?.(path.join(here, '..', '..', '.env'))
} catch {
  // No .env file — the process environment is used as-is.
}
