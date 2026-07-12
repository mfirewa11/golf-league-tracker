import 'server-only'
import { createServiceClient } from '@/lib/supabase/server'

/**
 * Throws if userId is not allowed to enter scores for pairingId in eventId.
 * Admins can always enter; non-admins need score_entry_permission =
 * 'group_members_and_admins' AND must be in one of the pairing's teams.
 * Called by every handler that writes to hole_scores.
 */
export async function assertCanEnterScores(
  userId: string,
  eventId: string,
  pairingId: string,
): Promise<void> {
  const service = createServiceClient()

  const { data: event } = await service
    .from('events')
    .select('season_id')
    .eq('id', eventId)
    .single()
  if (!event) throw new Error('Event not found')

  const { data: season } = await service
    .from('seasons')
    .select('league_id')
    .eq('id', event.season_id)
    .single()
  if (!season) throw new Error('Season not found')

  const { data: league } = await service
    .from('leagues')
    .select('score_entry_permission')
    .eq('id', season.league_id)
    .single()
  if (!league) throw new Error('League not found')

  const { data: membership } = await service
    .from('league_memberships')
    .select('role')
    .eq('league_id', season.league_id)
    .eq('user_id', userId)
    .single()
  if (!membership) throw new Error('Not a league member')

  if (membership.role === 'admin') return

  if (league.score_entry_permission === 'admins_only') {
    throw new Error('Only admins can enter scores for this league')
  }

  const { data: pairing } = await service
    .from('event_pairings')
    .select('team_a_id, team_b_id')
    .eq('id', pairingId)
    .eq('event_id', eventId)
    .single()
  if (!pairing) throw new Error('Pairing not found')

  const teamIds = [pairing.team_a_id, pairing.team_b_id].filter(Boolean) as string[]

  const { data: member } = await service
    .from('event_team_members')
    .select('id')
    .in('event_team_id', teamIds)
    .eq('user_id', userId)
    .maybeSingle()

  if (!member) throw new Error('You are not in this scoring group')
}
