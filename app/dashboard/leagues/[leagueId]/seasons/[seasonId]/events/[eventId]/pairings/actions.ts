'use server'

import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getUser } from '@/lib/dal'
import { circleMethod, addMinutesToTime, setsEqual } from '@/lib/scheduler'

async function requireLeagueAdmin(leagueId: string): Promise<string> {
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

async function getLeagueIdForEvent(eventId: string): Promise<string> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('events')
    .select('season_id, seasons(league_id)')
    .eq('id', eventId)
    .single()
  if (!data) throw new Error('Event not found')
  const season = data.seasons as unknown as { league_id: string } | null
  if (!season) throw new Error('Season not found')
  return season.league_id
}

// ============================================================
// Generate (or regenerate) pairings
// ============================================================

export async function generatePairingsAction(formData: FormData): Promise<void> {
  const eventId = formData.get('event_id') as string
  const seasonId = formData.get('season_id') as string
  const leagueId = formData.get('league_id') as string
  if (!eventId || !seasonId || !leagueId) return

  try {
    await requireLeagueAdmin(leagueId)
  } catch {
    return
  }

  const service = createServiceClient()

  // Fetch event details
  const { data: event } = await service
    .from('events')
    .select('id, event_number, format, team_size, season_id, tee_time_start, tee_time_interval_minutes')
    .eq('id', eventId)
    .single()
  if (!event) return

  // Fetch all season_teams for this season (ordered by team_number for a stable sort)
  const { data: seasonTeams } = await service
    .from('season_teams')
    .select('id, team_number')
    .eq('season_id', seasonId)
    .order('team_number')
  if (!seasonTeams?.length) return

  // Upsert event_teams from season_teams (skip already-existing ones)
  const { data: existingEventTeams } = await service
    .from('event_teams')
    .select('id, season_team_id')
    .eq('event_id', eventId)

  const existingSeasonTeamIds = new Set(
    (existingEventTeams ?? []).map((t) => t.season_team_id).filter(Boolean) as string[],
  )

  const toInsert = seasonTeams
    .filter((st) => !existingSeasonTeamIds.has(st.id))
    .map((st) => ({ event_id: eventId, season_team_id: st.id, no_show: false }))

  if (toInsert.length > 0) {
    await service.from('event_teams').insert(toInsert)
  }

  // Re-fetch event_teams after upsert
  const { data: allEventTeams } = await service
    .from('event_teams')
    .select('id, season_team_id')
    .eq('event_id', eventId)

  if (!allEventTeams?.length) return

  // Get locked pairings — they survive regeneration
  const { data: lockedPairings } = await service
    .from('event_pairings')
    .select('id, team_a_id, team_b_id, tee_time_slot_index')
    .eq('event_id', eventId)
    .eq('locked', true)

  // Identify teams covered by locked pairings
  const lockedTeamIds = new Set<string>()
  for (const p of lockedPairings ?? []) {
    lockedTeamIds.add(p.team_a_id)
    if (p.team_b_id) lockedTeamIds.add(p.team_b_id)
  }

  // Unlocked teams are scheduled by the circle method
  const unlockedTeamIds = allEventTeams
    .filter((t) => !lockedTeamIds.has(t.id))
    .map((t) => t.id)

  // Derive rotation round by counting compatible prior events
  // Compatible = same season, same format, same team_size, same season_team roster
  const { data: priorEvents } = await service
    .from('events')
    .select('id')
    .eq('season_id', seasonId)
    .eq('format', event.format)
    .eq('team_size', event.team_size)
    .lt('event_number', event.event_number)
    .neq('id', eventId)

  const currentSeasonTeamIdSet = new Set(seasonTeams.map((st) => st.id))
  let compatibleCount = 0

  for (const pe of priorEvents ?? []) {
    const { data: pairEventTeams } = await service
      .from('event_teams')
      .select('season_team_id')
      .eq('event_id', pe.id)
      .not('season_team_id', 'is', null)

    const peIds = new Set<string>(
      (pairEventTeams ?? []).map((t) => t.season_team_id).filter(Boolean) as string[],
    )
    if (setsEqual(peIds, currentSeasonTeamIdSet)) compatibleCount++
  }

  const round = compatibleCount

  // Run circle method on unlocked teams
  const newPairings = circleMethod(unlockedTeamIds, round)

  // Slot assignment: locked pairings keep their slot_index; new ones fill the gaps
  const lockedSlotSet = new Set((lockedPairings ?? []).map((p) => p.tee_time_slot_index))
  const totalPairings = newPairings.length + (lockedPairings?.length ?? 0)
  const availableSlots: number[] = []
  for (let i = 0; i < totalPairings; i++) {
    if (!lockedSlotSet.has(i)) availableSlots.push(i)
  }

  // Delete existing unlocked pairings
  await service.from('event_pairings').delete().eq('event_id', eventId).eq('locked', false)

  // Insert new pairings
  const rows = newPairings.map((p, i) => {
    const slot = availableSlots[i] ?? totalPairings + i // safety fallback
    return {
      event_id: eventId,
      team_a_id: p.teamAId,
      team_b_id: p.teamBId,
      tee_time_slot_index: slot,
      tee_time: addMinutesToTime(event.tee_time_start, slot * event.tee_time_interval_minutes),
      locked: false,
    }
  })

  if (rows.length > 0) {
    await service.from('event_pairings').insert(rows)
  }

  revalidatePath(
    `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/pairings`,
  )
}

// ============================================================
// Toggle pairing lock
// ============================================================

export async function togglePairingLockAction(formData: FormData): Promise<void> {
  const pairingId = formData.get('pairing_id') as string
  const locked = formData.get('locked') === 'true'
  const eventId = formData.get('event_id') as string
  const seasonId = formData.get('season_id') as string
  const leagueId = formData.get('league_id') as string
  if (!pairingId || !eventId || !seasonId || !leagueId) return

  try {
    await requireLeagueAdmin(leagueId)
  } catch {
    return
  }

  const service = createServiceClient()
  await service.from('event_pairings').update({ locked }).eq('id', pairingId)

  revalidatePath(
    `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/pairings`,
  )
}
