import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getUser } from '@/lib/dal'
import { assertCanEnterScores } from '@/lib/score-entry'
import { createServiceClient } from '@/lib/supabase/server'

const UpsertSchema = z
  .object({
    event_id: z.string().uuid(),
    pairing_id: z.string().uuid(),
    hole_number: z.number().int().min(1).max(18),
    strokes: z.number().int().min(1).max(20),
    user_id: z.string().uuid().optional(),
    event_team_id: z.string().uuid().optional(),
  })
  .refine((d) => d.user_id || d.event_team_id, {
    message: 'user_id or event_team_id is required',
  })

const DeleteSchema = z
  .object({
    event_id: z.string().uuid(),
    pairing_id: z.string().uuid(),
    hole_number: z.number().int().min(1).max(18),
    user_id: z.string().uuid().optional(),
    event_team_id: z.string().uuid().optional(),
  })
  .refine((d) => d.user_id || d.event_team_id, {
    message: 'user_id or event_team_id is required',
  })

export async function POST(req: NextRequest) {
  const user = await getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const result = UpsertSchema.safeParse(body)
  if (!result.success) {
    return NextResponse.json({ error: result.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }

  const { event_id, pairing_id, hole_number, strokes, user_id, event_team_id } = result.data

  try {
    await assertCanEnterScores(user.id, event_id, pairing_id)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 })
  }

  const service = createServiceClient()

  // Find existing non-superseded, non-ghost row for this cell.
  // Write pattern: individual_stroke → user_id only; scramble → event_team_id only;
  // best_ball/team_stroke → both set.
  let existingId: string | null = null
  let existingStrokes: number | null = null

  if (user_id && !event_team_id) {
    // individual_stroke
    const { data } = await service
      .from('hole_scores')
      .select('id, strokes')
      .eq('event_id', event_id)
      .eq('hole_number', hole_number)
      .eq('user_id', user_id)
      .is('event_team_id', null)
      .eq('is_superseded', false)
      .eq('is_ghost', false)
      .maybeSingle()
    existingId = data?.id ?? null
    existingStrokes = data?.strokes ?? null
  } else if (event_team_id && !user_id) {
    // scramble
    const { data } = await service
      .from('hole_scores')
      .select('id, strokes')
      .eq('event_id', event_id)
      .eq('hole_number', hole_number)
      .is('user_id', null)
      .eq('event_team_id', event_team_id)
      .eq('is_superseded', false)
      .eq('is_ghost', false)
      .maybeSingle()
    existingId = data?.id ?? null
    existingStrokes = data?.strokes ?? null
  } else {
    // best_ball / team_stroke — both set
    const { data } = await service
      .from('hole_scores')
      .select('id, strokes')
      .eq('event_id', event_id)
      .eq('hole_number', hole_number)
      .eq('user_id', user_id!)
      .eq('event_team_id', event_team_id!)
      .eq('is_superseded', false)
      .eq('is_ghost', false)
      .maybeSingle()
    existingId = data?.id ?? null
    existingStrokes = data?.strokes ?? null
  }

  if (existingId) {
    const changed = existingStrokes !== strokes
    const { error } = await service
      .from('hole_scores')
      .update({
        strokes,
        was_corrected: changed,
        edited_by: changed ? user.id : undefined,
        edited_at: changed ? new Date().toISOString() : undefined,
      })
      .eq('id', existingId)

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  } else {
    const { error } = await service.from('hole_scores').insert({
      event_id,
      hole_number,
      strokes,
      user_id: user_id ?? null,
      event_team_id: event_team_id ?? null,
      is_ghost: false,
      is_superseded: false,
    })

    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}

// Called when undo reverts a cell to empty (the hole had no score before this session).
export async function DELETE(req: NextRequest) {
  const user = await getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const result = DeleteSchema.safeParse(body)
  if (!result.success) {
    return NextResponse.json({ error: result.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
  }

  const { event_id, pairing_id, hole_number, user_id, event_team_id } = result.data

  try {
    await assertCanEnterScores(user.id, event_id, pairing_id)
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 403 })
  }

  const service = createServiceClient()

  let query = service
    .from('hole_scores')
    .delete()
    .eq('event_id', event_id)
    .eq('hole_number', hole_number)
    .eq('is_superseded', false)
    .eq('is_ghost', false)

  if (user_id && !event_team_id) {
    query = query.eq('user_id', user_id).is('event_team_id', null)
  } else if (event_team_id && !user_id) {
    query = query.is('user_id', null).eq('event_team_id', event_team_id)
  } else {
    query = query.eq('user_id', user_id!).eq('event_team_id', event_team_id!)
  }

  const { error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ ok: true })
}
