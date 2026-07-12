import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createServiceClient } from '@/lib/supabase/server'
import ScorecardGrid, { type GridPlayer, type HoleInfo, type ExistingScore } from './_components/scorecard-grid'

interface Props {
  params: Promise<{
    leagueId: string
    seasonId: string
    eventId: string
    pairingId: string
  }>
}

export default async function ScoreEntryPage({ params }: Props) {
  const { leagueId, seasonId, eventId, pairingId } = await params
  const user = await requireUser()
  const service = createServiceClient()

  // Verify league membership
  const { data: membership } = await service
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()
  if (!membership) redirect('/dashboard')

  const isAdmin = membership.role === 'admin'

  // Load event
  const { data: event } = await service
    .from('events')
    .select('id, event_number, format, holes_played, start_hole, course_tee_id, season_id, score_entry_permission:seasons(leagues(score_entry_permission))')
    .eq('id', eventId)
    .single()
  if (!event || event.season_id !== seasonId) {
    redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}`)
  }

  // Verify score entry permission for non-admins
  if (!isAdmin) {
    const leagueData = (event as unknown as {
      score_entry_permission: { leagues: { score_entry_permission: string } | null } | null
    }).score_entry_permission
    const permission = (leagueData as unknown as { leagues: { score_entry_permission: string } | null } | null)
      ?.leagues?.score_entry_permission ?? 'admins_only'
    if (permission === 'admins_only') {
      redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}`)
    }
  }

  // Load pairing
  const { data: pairing } = await service
    .from('event_pairings')
    .select('id, tee_time, team_a_id, team_b_id')
    .eq('id', pairingId)
    .eq('event_id', eventId)
    .single()
  if (!pairing) redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/pairings`)

  // Verify player is in this pairing (non-admins only)
  if (!isAdmin) {
    const teamIds = [pairing.team_a_id, pairing.team_b_id].filter(Boolean) as string[]
    const { data: memberCheck } = await service
      .from('event_team_members')
      .select('id')
      .in('event_team_id', teamIds)
      .eq('user_id', user.id)
      .maybeSingle()
    if (!memberCheck) redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/pairings`)
  }

  // Load teams + members for this pairing
  const teamIds = [pairing.team_a_id, pairing.team_b_id].filter(Boolean) as string[]
  const { data: eventTeams } = await service
    .from('event_teams')
    .select('id, season_team_id, no_show, season_teams(team_number, name)')
    .in('id', teamIds)

  const { data: teamMembers } = await service
    .from('event_team_members')
    .select('id, event_team_id, user_id, is_sub, users(display_name)')
    .in('event_team_id', teamIds)

  // Load course holes for this tee
  const { data: courseHoles } = await service
    .from('course_holes')
    .select('hole_number, par')
    .eq('course_tee_id', event.course_tee_id)
    .order('hole_number')

  // Determine holes in play
  const holesInPlay: HoleInfo[] = (courseHoles ?? []).filter((h) => {
    if (event.holes_played === 18) return true
    return h.hole_number >= event.start_hole && h.hole_number <= event.start_hole + 8
  }).map((h) => ({ holeNumber: h.hole_number, par: h.par }))

  // Build player rows based on format
  const format = event.format as string
  const players: GridPlayer[] = []

  if (format === 'scramble') {
    // One row per team
    for (const teamId of [pairing.team_a_id, pairing.team_b_id]) {
      if (!teamId) continue
      const et = (eventTeams ?? []).find((t) => t.id === teamId)
      const st = et?.season_teams as unknown as { team_number: number; name: string | null } | null
      const members = (teamMembers ?? []).filter((m) => m.event_team_id === teamId)
      const memberNames = members
        .map((m) => (m.users as unknown as { display_name: string } | null)?.display_name ?? 'Player')
        .join(' & ')
      const teamLabel = st ? `Team ${st.team_number}${st.name ? ` — ${st.name}` : ''}` : 'Team'
      players.push({
        rowKey: teamId,
        label: `${teamLabel} (${memberNames})`,
        userId: null,
        eventTeamId: teamId,
      })
    }
  } else {
    // One row per player — individual_stroke sets only user_id; best_ball/team_stroke set both
    for (const teamId of [pairing.team_a_id, pairing.team_b_id]) {
      if (!teamId) continue
      const et = (eventTeams ?? []).find((t) => t.id === teamId)
      const st = et?.season_teams as unknown as { team_number: number; name: string | null } | null
      const members = (teamMembers ?? []).filter((m) => m.event_team_id === teamId)
      for (const m of members) {
        const displayName = (m.users as unknown as { display_name: string } | null)?.display_name ?? 'Player'
        const teamLabel = st ? ` (Team ${st.team_number})` : ''
        players.push({
          rowKey: m.user_id,
          label: `${displayName}${teamLabel}`,
          userId: m.user_id,
          eventTeamId: format === 'individual_stroke' ? null : teamId,
        })
      }
    }
  }

  // Load existing hole scores for these players
  const userIds = players.map((p) => p.userId).filter(Boolean) as string[]
  const teamRowIds = players.map((p) => p.eventTeamId).filter(Boolean) as string[]

  const scoreQueries: Promise<unknown>[] = []

  let existingScores: ExistingScore[] = []

  if (format === 'scramble' && teamRowIds.length > 0) {
    const { data } = await service
      .from('hole_scores')
      .select('event_team_id, hole_number, strokes')
      .eq('event_id', eventId)
      .in('event_team_id', teamRowIds)
      .is('user_id', null)
      .eq('is_superseded', false)
      .eq('is_ghost', false)
    existingScores = (data ?? []).map((r) => ({
      rowKey: r.event_team_id!,
      holeNumber: r.hole_number,
      strokes: r.strokes,
    }))
  } else if (userIds.length > 0) {
    const { data } = await service
      .from('hole_scores')
      .select('user_id, hole_number, strokes')
      .eq('event_id', eventId)
      .in('user_id', userIds)
      .eq('is_superseded', false)
      .eq('is_ghost', false)
    existingScores = (data ?? []).map((r) => ({
      rowKey: r.user_id!,
      holeNumber: r.hole_number,
      strokes: r.strokes,
    }))
  }

  void scoreQueries // suppress lint

  // Load round submissions to know who is already done
  const submittedKeys = new Set<string>()
  if (format === 'scramble' && teamRowIds.length > 0) {
    const { data } = await service
      .from('round_submissions')
      .select('event_team_id')
      .eq('event_id', eventId)
      .in('event_team_id', teamRowIds)
    for (const r of data ?? []) {
      if (r.event_team_id) submittedKeys.add(r.event_team_id)
    }
  } else if (userIds.length > 0) {
    const { data } = await service
      .from('round_submissions')
      .select('user_id')
      .eq('event_id', eventId)
      .in('user_id', userIds)
    for (const r of data ?? []) {
      if (r.user_id) submittedKeys.add(r.user_id)
    }
  }

  function formatTime(t: string) {
    const [h, m] = t.split(':').map(Number)
    const ampm = h >= 12 ? 'PM' : 'AM'
    const dh = h % 12 === 0 ? 12 : h % 12
    return `${dh}:${String(m).padStart(2, '0')} ${ampm}`
  }

  const backHref = `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/pairings`

  const FORMAT_LABELS: Record<string, string> = {
    individual_stroke: 'Individual stroke',
    team_stroke: 'Team stroke',
    scramble: 'Scramble',
    best_ball: 'Best ball',
  }

  return (
    <div className="max-w-4xl">
      <div className="mb-5">
        <Link href={backHref} className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
          ← Pairings
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-2">Score entry</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Event #{event.event_number} · {FORMAT_LABELS[format] ?? format} ·{' '}
          {event.holes_played} holes · Tee time {formatTime(pairing.tee_time)}
        </p>
      </div>

      <ScorecardGrid
        eventId={eventId}
        pairingId={pairingId}
        leagueId={leagueId}
        seasonId={seasonId}
        format={format}
        holesPlayed={event.holes_played}
        startHole={event.start_hole}
        holes={holesInPlay}
        players={players}
        existingScores={existingScores}
        submittedPlayerKeys={Array.from(submittedKeys)}
      />
    </div>
  )
}
