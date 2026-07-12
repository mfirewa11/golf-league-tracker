'use server'

import { z } from 'zod'
import { redirect } from 'next/navigation'
import { createServiceClient } from '@/lib/supabase/server'
import { getUser } from '@/lib/dal'

export type ActionState =
  | { error?: string; fieldErrors?: Record<string, string[] | undefined> }
  | undefined

// ============================================================
// Authorization helpers
// ============================================================

async function requireCourseOwner(courseId: string): Promise<string> {
  const user = await getUser()
  if (!user) throw new Error('Unauthorized')
  const service = createServiceClient()
  const { data } = await service
    .from('courses')
    .select('created_by')
    .eq('id', courseId)
    .single()
  if (!data || data.created_by !== user.id) throw new Error('Forbidden')
  return user.id
}

// ============================================================
// Course CRUD
// ============================================================

const CourseSchema = z.object({
  name: z.string().min(1, 'Name is required').trim(),
})

export async function createCourseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const user = await getUser()
  if (!user) return { error: 'Not authenticated' }

  const result = CourseSchema.safeParse({ name: formData.get('name') })
  if (!result.success) return { fieldErrors: result.error.flatten().fieldErrors }

  const service = createServiceClient()
  const { data: course, error } = await service
    .from('courses')
    .insert({ name: result.data.name, created_by: user.id })
    .select('id')
    .single()

  if (error || !course) return { error: error?.message ?? 'Failed to create course' }

  redirect(`/dashboard/courses/${course.id}`)
}

export async function updateCourseAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const courseId = formData.get('course_id') as string
  if (!courseId) return { error: 'Missing course ID' }

  try {
    await requireCourseOwner(courseId)
  } catch {
    return { error: 'Forbidden' }
  }

  const result = CourseSchema.safeParse({ name: formData.get('name') })
  if (!result.success) return { fieldErrors: result.error.flatten().fieldErrors }

  const service = createServiceClient()
  const { error } = await service
    .from('courses')
    .update({ name: result.data.name })
    .eq('id', courseId)

  if (error) return { error: error.message }

  redirect(`/dashboard/courses/${courseId}`)
}

// ============================================================
// Tee CRUD
// ============================================================

const TeeSchema = z.object({
  course_id: z.string().uuid(),
  name: z.string().min(1, 'Name is required').trim(),
  course_rating: z.coerce.number().min(25).max(85),
  slope_rating: z.coerce.number().int().min(55).max(155),
  front9_course_rating: z.coerce.number().min(20).max(50).optional(),
  front9_slope_rating: z.coerce.number().int().min(55).max(155).optional(),
  back9_course_rating: z.coerce.number().min(20).max(50).optional(),
  back9_slope_rating: z.coerce.number().int().min(55).max(155).optional(),
  holes_count: z.coerce
    .number()
    .int()
    .refine((v) => v === 9 || v === 18, 'Must be 9 or 18'),
})

function parseTeeFormData(formData: FormData) {
  const opt = (key: string): string | undefined => {
    const v = formData.get(key)
    return v !== null && String(v).trim() !== '' ? String(v) : undefined
  }
  return TeeSchema.safeParse({
    course_id: formData.get('course_id'),
    name: formData.get('name'),
    course_rating: formData.get('course_rating'),
    slope_rating: formData.get('slope_rating'),
    front9_course_rating: opt('front9_course_rating'),
    front9_slope_rating: opt('front9_slope_rating'),
    back9_course_rating: opt('back9_course_rating'),
    back9_slope_rating: opt('back9_slope_rating'),
    holes_count: formData.get('holes_count') ?? '18',
  })
}

function buildTeePayload(data: z.output<typeof TeeSchema>) {
  return {
    name: data.name,
    course_rating: data.course_rating,
    slope_rating: data.slope_rating,
    front9_course_rating: data.front9_course_rating ?? null,
    front9_slope_rating: data.front9_slope_rating ?? null,
    back9_course_rating: data.back9_course_rating ?? null,
    back9_slope_rating: data.back9_slope_rating ?? null,
  }
}

export async function createTeeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const courseId = formData.get('course_id') as string
  if (!courseId) return { error: 'Missing course ID' }

  try {
    await requireCourseOwner(courseId)
  } catch {
    return { error: 'Forbidden' }
  }

  const result = parseTeeFormData(formData)
  if (!result.success) return { fieldErrors: result.error.flatten().fieldErrors }

  const service = createServiceClient()
  const { data: tee, error } = await service
    .from('course_tees')
    .insert({ course_id: courseId, ...buildTeePayload(result.data) })
    .select('id')
    .single()

  if (error || !tee) return { error: error?.message ?? 'Failed to create tee' }

  redirect(
    `/dashboard/courses/${courseId}/tees/${tee.id}/holes?holes=${result.data.holes_count}`,
  )
}

export async function updateTeeAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const teeId = formData.get('tee_id') as string
  const courseId = formData.get('course_id') as string
  if (!teeId || !courseId) return { error: 'Missing IDs' }

  try {
    await requireCourseOwner(courseId)
  } catch {
    return { error: 'Forbidden' }
  }

  const result = parseTeeFormData(formData)
  if (!result.success) return { fieldErrors: result.error.flatten().fieldErrors }

  const service = createServiceClient()
  const { error } = await service
    .from('course_tees')
    .update(buildTeePayload(result.data))
    .eq('id', teeId)

  if (error) return { error: error.message }

  redirect(`/dashboard/courses/${courseId}/tees/${teeId}`)
}

// ============================================================
// Hole entry (bulk upsert)
// ============================================================

export async function upsertHolesAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const teeId = formData.get('tee_id') as string
  const courseId = formData.get('course_id') as string
  const holesCount = parseInt((formData.get('holes_count') as string) ?? '18', 10)

  if (!teeId || !courseId) return { error: 'Missing IDs' }

  try {
    await requireCourseOwner(courseId)
  } catch {
    return { error: 'Forbidden' }
  }

  const rows: { hole_number: number; par: number; stroke_index: number }[] = []
  const fieldErrors: Record<string, string[]> = {}

  for (let i = 1; i <= holesCount; i++) {
    const par = parseInt((formData.get(`par_${i}`) as string) ?? '', 10)
    const si = parseInt((formData.get(`stroke_index_${i}`) as string) ?? '', 10)

    if (isNaN(par) || par < 3 || par > 6) {
      fieldErrors[`par_${i}`] = ['Enter a par value (3–6)']
    }
    if (isNaN(si) || si < 1 || si > 18) {
      fieldErrors[`stroke_index_${i}`] = ['Enter a stroke index (1–18)']
    }

    if (!fieldErrors[`par_${i}`] && !fieldErrors[`stroke_index_${i}`]) {
      rows.push({ hole_number: i, par, stroke_index: si })
    }
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors }

  const strokeIndexes = rows.map((r) => r.stroke_index)
  if (new Set(strokeIndexes).size !== strokeIndexes.length) {
    return { error: 'Each stroke index (1–18) must be used exactly once across all holes.' }
  }

  const service = createServiceClient()
  const { error } = await service
    .from('course_holes')
    .upsert(
      rows.map((r) => ({ course_tee_id: teeId, ...r })),
      { onConflict: 'course_tee_id,hole_number' },
    )

  if (error) return { error: error.message }

  redirect(`/dashboard/courses/${courseId}/tees/${teeId}`)
}
