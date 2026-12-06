import { z } from 'zod'

const optionalString = (max) => z.string().max(max).optional().nullable()

const dateKey = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date.')
const timeKey = z.string().regex(/^\d{2}:\d{2}$/, 'Use a valid time.')

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(160)
  .email('Enter a valid email address.')

export const signupSchema = z.object({
  name: z.string().trim().min(1, 'Tell us your name.').max(60, 'Keep your name under 60 characters.'),
  email: emailSchema,
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
})

export const signinSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password.').max(200),
})

export const emailOnlySchema = z.object({ email: emailSchema })

export const resetPasswordSchema = z.object({
  token: z.string().min(10, 'This reset link looks invalid.'),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
})

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Enter your current password.'),
  password: z.string().min(8, 'Use at least 8 characters.').max(200),
})

export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm.'),
})

export const profileSchema = z.object({
  name: z.string().trim().min(1, 'Tell us your name.').max(60, 'Keep your name under 60 characters.'),
})

const taskFields = {
  title: z.string().trim().min(1, 'Give the task a title.').max(200),
  description: optionalString(2000),
  notes: optionalString(8000),
  status: z.enum(['todo', 'in_progress', 'done']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  dueDate: dateKey.optional().nullable(),
  dueTime: timeKey.optional().nullable(),
  reminderAt: z.string().max(40).optional().nullable(),
  recurrence: z.enum(['none', 'daily', 'weekdays', 'weekly', 'monthly']).optional(),
  projectId: z.string().max(64).optional().nullable(),
  categoryId: z.string().max(64).optional().nullable(),
  parentId: z.string().max(64).optional().nullable(),
  tagIds: z.array(z.string().max(64)).max(20).optional(),
  sortOrder: z.number().int().min(0).max(1_000_000).optional(),
}

export const taskCreateSchema = z.object(taskFields)
export const taskUpdateSchema = z.object({ ...taskFields, title: taskFields.title.optional() })

export const projectCreateSchema = z.object({
  name: z.string().trim().min(1, 'Name the project.').max(80),
  description: optionalString(600),
  color: z.string().max(20).optional(),
  icon: z.string().max(20).optional(),
  deadline: dateKey.optional().nullable(),
  status: z.enum(['active', 'archived']).optional(),
})

export const projectUpdateSchema = projectCreateSchema.partial()

export const categorySchema = z.object({
  name: z.string().trim().min(1, 'Name the category.').max(40),
  color: z.string().max(20).optional(),
})

export const tagSchema = z.object({ name: z.string().trim().min(1, 'Name the tag.').max(30) })

export const preferencesSchema = z.object({
  theme: z.enum(['dark', 'light']).optional(),
  language: z.enum(['en', 'fr']).optional(),
  timezone: z.string().max(60).optional(),
  weekStart: z.number().int().min(0).max(6).optional(),
  dateFormat: z.enum(['dd/MM/yyyy', 'MM/dd/yyyy', 'yyyy-MM-dd']).optional(),
  workStyle: z.enum(['deep_work', 'sprints', 'balanced', 'reactive']).optional().nullable(),
  workStart: timeKey.optional(),
  workEnd: timeKey.optional(),
  goals: z.array(z.string().max(40)).max(8).optional(),
  role: optionalString(60),
  teamSize: optionalString(30),
  bio: optionalString(400),
  emailNotifications: z.boolean().optional(),
  inAppNotifications: z.boolean().optional(),
  reminderLeadMinutes: z.number().int().min(0).max(1440).optional(),
  density: z.enum(['comfortable', 'compact']).optional(),
  reduceMotion: z.boolean().optional(),
  accent: z.enum(['violet', 'magenta', 'azure']).optional(),
})

export const focusSessionSchema = z.object({
  taskId: z.string().max(64).optional().nullable(),
  mode: z.enum(['focus', 'short_break', 'long_break']).optional(),
  durationMinutes: z.number().int().min(1).max(180),
  completed: z.boolean().optional(),
  startedAt: z.string().max(40).optional(),
})
