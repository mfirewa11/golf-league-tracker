'use server'

import { revalidatePath } from 'next/cache'
import { getUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/server'
import { runHandicapEngine } from '@/lib/handicap'

export type ResolveActionState = { error?: string } | undefined

async function requireAdmin(leagueId: string): Promise<string> {
  const user = await getUser()
  if (!user) throw new Error('Unauthorized')
  const supabase = await createClient()
  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()
  if (!membership || membership.role !== 'admin') throw new Error('Forbidden')
  return user.id
}

export async function resolveConflictAction(
  _prev: ResolveActionState,
  formData: FormData,
): Promise<ResolveActionState> {
  const conflictId = formData.get('conflict_id') as string | null
  const winningHoleScoreId = formData.get('winning_hole_score_id') as string | null
  const leagueId = formData.get('league_id') as string | null
  const seasonId = formData.get('season_id') as string | null
  const eventId = formData.get('event_id') as string | null

  if (!conflictId || !winningHoleScoreId || !leagueId || !seasonId || !eventId) {
    return { error: 'Missing parameters' }
  }

  let adminUserId: string
  try {
    adminUserId = await requireAdmin(leagueId)
  } catch (e) {
    return { error: (e as Error).message }
  }

  const service = createServiceClient()

  // Load conflict to validate and determine the losing score id
  const { data: conflict } = await service
    .from('score_conflicts')
    .select('id, source_a_hole_score_id, source_b_hole_score_id, user_id, status')
    .eq('id', conflictId)
    .eq('event_id', eventId)
    .single()

  if (!conflict) return { error: 'Conflict not found' }
  if ((conflict.status as string) === 'resolved') return { error: 'Already resolved' }

  const sourceA = conflict.source_a_hole_score_id as string
  const sourceB = conflict.source_b_hole_score_id as string

  if (winningHoleScoreId !== sourceA && winningHoleScoreId !== sourceB) {
    return { error: 'Invalid winning score selection' }
  }

  const losingId = winningHoleScoreId === sourceA ? sourceB : sourceA

  // 1. Mark conflict resolved
  const { error: conflictErr } = await service
    .from('score_conflicts')
    .update({
      winning_hole_score_id: winningHoleScoreId,
      status: 'resolved',
      resolved_by: adminUserId,
      resolved_at: new Date().toISOString(),
    })
    .eq('id', conflictId)

  if (conflictErr) return { error: conflictErr.message }

  // 2. Flip is_superseded flags (losing row superseded, winning row not)
  await service.from('hole_scores').update({ is_superseded: true }).eq('id', losingId)
  await service.from('hole_scores').update({ is_superseded: false }).eq('id', winningHoleScoreId)

  // 3. Recompute handicap if event counts toward handicap and conflict is player-level (not scramble team)
  const affectedUserId = conflict.user_id as string | null
  if (affectedUserId) {
    const { data: event } = await service
      .from('events')
      .select('counts_toward_handicap')
      .eq('id', eventId)
      .single()

    if (event?.counts_toward_handicap) {
      // Only recompute if a handicap_history row exists for this round (i.e. round was fully submitted)
      const { count } = await service
        .from('handicap_history')
        .select('id', { count: 'exact', head: true })
        .eq('league_id', leagueId)
        .eq('user_id', affectedUserId)
        .eq('event_id', eventId)

      if ((count ?? 0) > 0) {
        // runHandicapEngine re-reads hole_scores with is_superseded=false — now uses the winning score.
        // persistHandicapHistory UPSERTs on (league_id,user_id,event_id), and the
        // on_handicap_history_change trigger resyncs league_memberships.league_handicap_index automatically.
        await runHandicapEngine(leagueId, affectedUserId, affectedUserId, eventId).catch(() => {})
      }
    }
  }

  revalidatePath(
    `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/conflicts`,
  )
  revalidatePath(
    `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}`,
  )

  return undefined
}
