'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getUser } from '@/lib/dal'
import { assertCanEnterScores } from '@/lib/score-entry'
import { createServiceClient } from '@/lib/supabase/server'
import { runHandicapEngine } from '@/lib/handicap'
import { computeAndPersistSkins } from '@/lib/skins'

export type SubmitResult = { error?: string } | undefined

const SubmitSchema = z.object({
  event_id: z.string().uuid(),
  pairing_id: z.string().uuid(),
  // For individual_stroke / best_ball / team_stroke: user_id; for scramble: event_team_id
  user_id: z.string().uuid().optional(),
  event_team_id: z.string().uuid().optional(),
  league_id: z.string().uuid(),
  season_id: z.string().uuid(),
}).refine((d) => d.user_id || d.event_team_id, {
  message: 'user_id or event_team_id required',
})

export async function submitRoundAction(
  _prev: SubmitResult,
  formData: FormData,
): Promise<SubmitResult> {
  const user = await getUser()
  if (!user) return { error: 'Not authenticated' }

  const raw = {
    event_id: formData.get('event_id'),
    pairing_id: formData.get('pairing_id'),
    user_id: formData.get('user_id') || undefined,
    event_team_id: formData.get('event_team_id') || undefined,
    league_id: formData.get('league_id'),
    season_id: formData.get('season_id'),
  }

  const result = SubmitSchema.safeParse(raw)
  if (!result.success) return { error: 'Invalid request' }

  const { event_id, pairing_id, user_id, event_team_id, league_id, season_id } = result.data

  try {
    await assertCanEnterScores(user.id, event_id, pairing_id)
  } catch (e) {
    return { error: (e as Error).message }
  }

  const service = createServiceClient()

  // Insert round_submissions. On conflict (already submitted) ignore — idempotent.
  // Write pattern: user_id only for individual-ball formats; event_team_id only for scramble.
  // (Unlike hole_scores, never set both — see hard rule 64.)
  const { error } = user_id
    ? await service.from('round_submissions').insert({ event_id, user_id, submitted_by: user.id })
    : await service.from('round_submissions').insert({ event_id, event_team_id: event_team_id!, submitted_by: user.id })

  // 23505 = unique violation — already submitted, treat as success
  if (error && error.code !== '23505') return { error: error.message }

  // Run handicap engine for individual-ball formats on first submission only.
  // Scramble is excluded — counts_toward_handicap is always false for scramble,
  // and there's no individual user_id to attribute the round to.
  const wasNewSubmission = !error
  if (wasNewSubmission && user_id) {
    await triggerHandicap(service, league_id, user_id, event_id).catch(console.error)
  }

  // Re-run skins engine on every submission (idempotent — upserts + delete/reinsert
  // ledger entries) so results stay current as rounds come in.
  computeAndPersistSkins(event_id, league_id).catch(console.error)

  revalidatePath(
    `/dashboard/leagues/${league_id}/seasons/${season_id}/events/${event_id}/score-entry/${pairing_id}`,
  )

  return undefined
}

/**
 * Determine the attributed user (respecting sub_scoring_rule) and call the engine.
 * Separated from submitRoundAction so failures don't block the submission response.
 */
async function triggerHandicap(
  service: ReturnType<typeof import('@/lib/supabase/server').createServiceClient>,
  leagueId: string,
  scoringUserId: string,
  eventId: string,
): Promise<void> {
  // Look up sub_scoring_rule on the event
  const { data: event } = await service
    .from('events')
    .select('sub_scoring_rule, counts_toward_handicap')
    .eq('id', eventId)
    .single()
  if (!event) return

  let attributedUserId = scoringUserId

  if (event.sub_scoring_rule === 'counts_for_absent') {
    // Find if the scoring user is a sub in this event
    const { data: eventTeams } = await service
      .from('event_teams')
      .select('id')
      .eq('event_id', eventId)
    const teamIds = (eventTeams ?? []).map((t) => t.id)
    if (teamIds.length > 0) {
      const { data: tm } = await service
        .from('event_team_members')
        .select('is_sub, sub_for_user_id')
        .in('event_team_id', teamIds)
        .eq('user_id', scoringUserId)
        .maybeSingle()
      if (tm?.is_sub && tm.sub_for_user_id) {
        attributedUserId = tm.sub_for_user_id
      }
    }
  }

  await runHandicapEngine(leagueId, scoringUserId, attributedUserId, eventId)
}
