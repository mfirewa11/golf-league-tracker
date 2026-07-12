import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import LeaderboardClient, { type LeaderboardRow } from './_components/leaderboard-client'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string; eventId: string }>
}

function strokesReceivedOnHole(courseHandicap: number, strokeIndex: number): number {
  let strokes = 0
  if (strokeIndex <= courseHandicap) strokes += 1
  if (courseHandicap > 18 && strokeIndex <= courseHandicap - 18) strokes += 1
  return strokes
}

const FORMAT_LABELS: Record<string, string> = {
  individual_stroke: 'Individual stroke',
  team_stroke: 'Team stroke',
  scramble: 'Scramble',
  best_ball: 'Best ball',
}

export default async function LeaderboardPage({ params }: Props) {
  const { leagueId, seasonId, eventId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()
  if (!membership) redirect('/dashboard')

  const service = createServiceClient()

  const { data: event } = await service
    .from('events')
    .select('id, event_number, date, format, holes_played, start_hole, course_tee_id, season_id')
    .eq('id', eventId)
    .single()
  if (!event || event.season_id !== seasonId) {
    redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}`)
  }

  // Fetch tee for slope (needed to convert handicap index → course handicap)
  const { data: tee } = await service
    .from('course_tees')
    .select('slope_rating, front9_slope_rating, back9_slope_rating')
    .eq('id', event.course_tee_id)
    .single()

  // Fetch all holes for this tee, then filter to those in play
  const { data: allHolesRaw } = await service
    .from('course_holes')
    .select('hole_number, par, stroke_index')
    .eq('course_tee_id', event.course_tee_id)
    .order('hole_number')

  const allHoles = allHolesRaw ?? []
  const holesInPlay = allHoles.filter((h) =>
    event.holes_played === 18
      ? true
      : h.hole_number >= event.start_hole && h.hole_number <= event.start_hole + 8,
  )

  // Pick slope matching the nine actually in play (ratingForEvent logic from technical-reference §5)
  const is9HoleCourse = allHoles.length === 9
  const slope = (() => {
    if (event.holes_played === 18) return tee?.slope_rating ?? 113
    if (is9HoleCourse) return tee?.slope_rating ?? 113
    if (event.start_hole === 1) return tee?.front9_slope_rating ?? tee?.slope_rating ?? 113
    return tee?.back9_slope_rating ?? tee?.slope_rating ?? 113
  })()

  const strokeIndexMap = new Map(holesInPlay.map((h) => [h.hole_number, h.stroke_index]))
  const parMap = new Map(holesInPlay.map((h) => [h.hole_number, h.par]))

  // Load event teams + their season-team display info
  const { data: eventTeams } = await service
    .from('event_teams')
    .select('id, season_teams(team_number, name)')
    .eq('event_id', eventId)

  const eventTeamIds = (eventTeams ?? []).map((t) => t.id)

  // Load all event team members with display names
  const { data: teamMembersRaw } = await service
    .from('event_team_members')
    .select('user_id, event_team_id, users(display_name)')
    .in('event_team_id', eventTeamIds.length > 0 ? eventTeamIds : ['00000000-0000-0000-0000-000000000000'])

  const teamMembers = teamMembersRaw ?? []

  // Load league_handicap_index for each player in this event
  const userIds = [...new Set(teamMembers.map((m) => m.user_id))]
  const { data: membershipsRaw } = await service
    .from('league_memberships')
    .select('user_id, league_handicap_index')
    .eq('league_id', leagueId)
    .in('user_id', userIds.length > 0 ? userIds : ['00000000-0000-0000-0000-000000000000'])

  const handicapMap = new Map(
    (membershipsRaw ?? []).map((m) => [m.user_id, m.league_handicap_index as number | null]),
  )

  // Load all live hole scores for this event
  const { data: holeScoresRaw } = await service
    .from('hole_scores')
    .select('user_id, event_team_id, hole_number, strokes')
    .eq('event_id', eventId)
    .eq('is_ghost', false)
    .eq('is_superseded', false)

  const holeScores = holeScoresRaw ?? []

  // Load round submissions to determine finished state
  const { data: submissionsRaw } = await service
    .from('round_submissions')
    .select('user_id, event_team_id')
    .eq('event_id', eventId)

  const submittedUserIds = new Set(
    (submissionsRaw ?? []).flatMap((s) => (s.user_id ? [s.user_id] : [])),
  )
  const submittedTeamIds = new Set(
    (submissionsRaw ?? []).flatMap((s) => (s.event_team_id ? [s.event_team_id] : [])),
  )

  const format = event.format as string
  const rows: LeaderboardRow[] = []

  if (format === 'scramble') {
    for (const et of eventTeams ?? []) {
      const st = et.season_teams as unknown as { team_number: number; name: string | null } | null
      const label = st
        ? `Team ${st.team_number}${st.name ? ` — ${st.name}` : ''}`
        : 'Team'

      // Scramble: user_id IS NULL, event_team_id is the key
      const teamScores = holeScores.filter(
        (s) => s.event_team_id === et.id && s.user_id === null,
      )
      const holesCompleted = teamScores.length
      const grossTotal =
        holesCompleted > 0 ? teamScores.reduce((sum, s) => sum + s.strokes, 0) : null
      const parForHolesPlayed =
        holesCompleted > 0
          ? teamScores.reduce((sum, s) => sum + (parMap.get(s.hole_number) ?? 0), 0)
          : null

      rows.push({
        key: et.id,
        label,
        isFinished: submittedTeamIds.has(et.id),
        holesCompleted,
        grossTotal,
        netTotal: null, // no team handicap allowance in v1
        parForHolesPlayed,
      })
    }
  } else {
    // individual_stroke / best_ball / team_stroke — one row per player
    for (const m of teamMembers) {
      const displayName =
        (m.users as unknown as { display_name: string } | null)?.display_name ?? 'Player'

      const handicapIndex = handicapMap.get(m.user_id) ?? null
      const courseHandicap =
        handicapIndex !== null ? Math.round((handicapIndex * slope) / 113) : null

      const playerScores = holeScores.filter((s) => s.user_id === m.user_id)
      const holesCompleted = playerScores.length
      const grossTotal =
        holesCompleted > 0 ? playerScores.reduce((sum, s) => sum + s.strokes, 0) : null
      const parForHolesPlayed =
        holesCompleted > 0
          ? playerScores.reduce((sum, s) => sum + (parMap.get(s.hole_number) ?? 0), 0)
          : null

      let netTotal: number | null = null
      if (grossTotal !== null && courseHandicap !== null) {
        const strokesReceived = playerScores.reduce((sum, s) => {
          const si = strokeIndexMap.get(s.hole_number)
          return si !== undefined ? sum + strokesReceivedOnHole(courseHandicap, si) : sum
        }, 0)
        netTotal = grossTotal - strokesReceived
      }

      rows.push({
        key: m.user_id,
        label: displayName,
        isFinished: submittedUserIds.has(m.user_id),
        holesCompleted,
        grossTotal,
        netTotal,
        parForHolesPlayed,
      })
    }
  }

  const backHref = `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}`

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <Link
          href={backHref}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← Event #{event.event_number}
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Leaderboard</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          {event.date} · {FORMAT_LABELS[format] ?? format} · {event.holes_played} holes
        </p>
      </div>

      <LeaderboardClient rows={rows} format={format} totalHoles={holesInPlay.length} />
    </div>
  )
}
