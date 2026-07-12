import 'server-only'
import { createServiceClient } from '@/lib/supabase/server'
import { courseHandicap } from '@/lib/handicap'

// ============================================================
// Public types
// ============================================================

export interface StandingsRow {
  seasonTeamId: string
  teamLabel: string
  memberNames: string[]
  totalPoints: number
  eventsPlayed: number
  back: number | null // null = leader
}

// ============================================================
// Private pure helpers
// ============================================================

function strokesReceived(chp: number, si: number): number {
  let n = 0
  if (si <= chp) n++
  if (chp > 18 && si <= chp - 18) n++
  return n
}

// Returns [pointsForA, pointsForB] for one hole (per_hole_1_0.5_0)
function holePoints(
  scoreA: number | null,
  scoreB: number | null,
): [number, number] {
  if (scoreA === null && scoreB === null) return [0, 0]
  if (scoreA === null) return [0, 1]
  if (scoreB === null) return [1, 0]
  if (scoreA < scoreB) return [1, 0]
  if (scoreB < scoreA) return [0, 1]
  return [0.5, 0.5]
}

// Gross or net score for a player on a hole
function playerHoleScore(
  userId: string,
  hole: number,
  basis: 'gross' | 'net',
  scoresByUser: Map<string, Map<number, number>>,
  chpMap: Map<string, number>,
  siMap: Map<number, number>,
): number | null {
  const gross = scoresByUser.get(userId)?.get(hole) ?? null
  if (gross === null) return null
  if (basis === 'gross') return gross
  const chp = chpMap.get(userId) ?? 0
  const si = siMap.get(hole)
  return si !== undefined ? gross - strokesReceived(chp, si) : gross
}

// ============================================================
// Main export
// ============================================================

export async function computeSeasonStandings(
  seasonId: string,
  leagueId: string,
): Promise<StandingsRow[]> {
  const service = createServiceClient()

  // --- Events ---
  const { data: eventsRaw } = await service
    .from('events')
    .select(
      'id, format, holes_played, start_hole, course_tee_id, points_scoring_basis, team_stroke_basis, short_handed_points_rule, team_no_show_rule',
    )
    .eq('season_id', seasonId)
    .order('event_number')
  const events = eventsRaw ?? []
  if (events.length === 0) return []
  const eventIds = events.map((e) => e.id)

  // --- Event pairings ---
  const { data: pairingsRaw } = await service
    .from('event_pairings')
    .select('event_id, team_a_id, team_b_id')
    .in('event_id', eventIds)
  const pairings = pairingsRaw ?? []

  // --- Event teams ---
  const { data: eventTeamsRaw } = await service
    .from('event_teams')
    .select('id, event_id, season_team_id, no_show')
    .in('event_id', eventIds)
  const eventTeams = eventTeamsRaw ?? []
  const eventTeamMap = new Map(eventTeams.map((t) => [t.id, t]))
  const eventTeamIds = eventTeams.map((t) => t.id)
  const DUMMY = '00000000-0000-0000-0000-000000000000'

  // --- Season teams ---
  const { data: seasonTeamsRaw } = await service
    .from('season_teams')
    .select('id, team_number, name')
    .eq('season_id', seasonId)
    .order('team_number')
  const seasonTeams = seasonTeamsRaw ?? []
  const seasonTeamIds = seasonTeams.map((st) => st.id)

  // --- Event team members (natural order = insertion order in practice) ---
  const { data: etMembersRaw } = await service
    .from('event_team_members')
    .select('event_team_id, user_id')
    .in('event_team_id', eventTeamIds.length > 0 ? eventTeamIds : [DUMMY])
  const etMembers = etMembersRaw ?? []

  // event_team_id → ordered member list
  const membersByEventTeam = new Map<string, string[]>()
  for (const m of etMembers) {
    const list = membersByEventTeam.get(m.event_team_id) ?? []
    list.push(m.user_id)
    membersByEventTeam.set(m.event_team_id, list)
  }

  // --- Season team members (for standings labels) ---
  const { data: stMembersRaw } = await service
    .from('season_team_members')
    .select('season_team_id, user_id')
    .in('season_team_id', seasonTeamIds.length > 0 ? seasonTeamIds : [DUMMY])
  const stMembers = stMembersRaw ?? []

  const membersBySeasonTeam = new Map<string, string[]>()
  for (const m of stMembers) {
    const list = membersBySeasonTeam.get(m.season_team_id) ?? []
    list.push(m.user_id)
    membersBySeasonTeam.set(m.season_team_id, list)
  }

  // --- User display names ---
  const allUserIds = [
    ...new Set([
      ...etMembers.map((m) => m.user_id),
      ...stMembers.map((m) => m.user_id),
    ]),
  ]
  const { data: usersRaw } = await service
    .from('users')
    .select('id, display_name')
    .in('id', allUserIds.length > 0 ? allUserIds : [DUMMY])
  const userNameMap = new Map(
    (usersRaw ?? []).map((u) => [u.id, u.display_name as string]),
  )

  // --- Hole scores (live rows only) ---
  const { data: holeScoresRaw } = await service
    .from('hole_scores')
    .select('event_id, user_id, event_team_id, hole_number, strokes')
    .in('event_id', eventIds)
    .eq('is_ghost', false)
    .eq('is_superseded', false)
  const holeScores = holeScoresRaw ?? []

  // --- Course tee slope ratings ---
  const teeIds = [...new Set(events.map((e) => e.course_tee_id))]
  const { data: teesRaw } = await service
    .from('course_tees')
    .select('id, slope_rating, front9_slope_rating, back9_slope_rating')
    .in('id', teeIds.length > 0 ? teeIds : [DUMMY])
  const teeMap = new Map((teesRaw ?? []).map((t) => [t.id, t]))

  // Tee hole count (to detect dedicated 9-hole vs 18-hole tee)
  const { data: allHolesRaw } = await service
    .from('course_holes')
    .select('course_tee_id, hole_number, stroke_index')
    .in('course_tee_id', teeIds.length > 0 ? teeIds : [DUMMY])
  const allHoles = allHolesRaw ?? []

  const teeHoleCount = new Map<string, number>()
  const siByTeeHole = new Map<string, Map<number, number>>()
  for (const h of allHoles) {
    teeHoleCount.set(h.course_tee_id, (teeHoleCount.get(h.course_tee_id) ?? 0) + 1)
    const siMap = siByTeeHole.get(h.course_tee_id) ?? new Map<number, number>()
    siMap.set(h.hole_number, h.stroke_index)
    siByTeeHole.set(h.course_tee_id, siMap)
  }

  // --- League memberships (handicap index) ---
  const { data: membershipsRaw } = await service
    .from('league_memberships')
    .select('user_id, league_handicap_index')
    .eq('league_id', leagueId)
  const handicapIndexMap = new Map(
    (membershipsRaw ?? []).map((m) => [
      m.user_id,
      (m.league_handicap_index as number | null) ?? 0,
    ]),
  )

  // ============================================================
  // Accumulate points per season_team_id
  // ============================================================
  const standingsPoints = new Map<string, number>()
  const standingsPlayed = new Map<string, number>()
  for (const st of seasonTeams) {
    standingsPoints.set(st.id, 0)
    standingsPlayed.set(st.id, 0)
  }

  for (const event of events) {
    const format = event.format as string
    const basis = event.points_scoring_basis as 'gross' | 'net'
    const teamStrokeBasis = event.team_stroke_basis as 'combined' | 'matched'
    const shortHandedRule = event.short_handed_points_rule as string
    const noShowRule = event.team_no_show_rule as string
    const holesPlayed = event.holes_played as number
    const startHole = event.start_hole as number
    const teeId = event.course_tee_id as string

    // Holes in play — inclusive range (hard rule 37)
    const minHole = startHole
    const maxHole = holesPlayed === 18 ? 18 : startHole + 8
    const holeRange: number[] = []
    for (let h = minHole; h <= maxHole; h++) holeRange.push(h)
    const totalHoles = holeRange.length

    // Slope for Course Handicap (ratingForEvent logic, technical-reference §5)
    const tee = teeMap.get(teeId)
    const holeCount = teeHoleCount.get(teeId) ?? 18
    const slope = (() => {
      if (holesPlayed === 18) return tee?.slope_rating ?? 113
      if (holeCount <= 9) return tee?.slope_rating ?? 113
      if (startHole === 1) return (tee?.front9_slope_rating ?? tee?.slope_rating) ?? 113
      return (tee?.back9_slope_rating ?? tee?.slope_rating) ?? 113
    })()

    // Stroke index map for this tee
    const siMap = siByTeeHole.get(teeId) ?? new Map<number, number>()

    // Course handicap per player
    const chpMap = new Map<string, number>()
    for (const [uid, idx] of handicapIndexMap) {
      chpMap.set(uid, courseHandicap(idx, slope))
    }

    // Hole scores for this event, keyed for fast access
    const eventScores = holeScores.filter((s) => s.event_id === event.id)

    // user_id → hole_number → strokes  (for individual-ball formats)
    const scoresByUser = new Map<string, Map<number, number>>()
    for (const s of eventScores) {
      if (s.user_id) {
        const m = scoresByUser.get(s.user_id) ?? new Map<number, number>()
        m.set(s.hole_number, s.strokes)
        scoresByUser.set(s.user_id, m)
      }
    }

    // event_team_id → hole_number → strokes  (for scramble: user_id=null rows)
    const scoresByTeam = new Map<string, Map<number, number>>()
    for (const s of eventScores) {
      if (s.event_team_id && !s.user_id) {
        const m = scoresByTeam.get(s.event_team_id) ?? new Map<number, number>()
        m.set(s.hole_number, s.strokes)
        scoresByTeam.set(s.event_team_id, m)
      }
    }

    // Pairings for this event
    const eventPairings = pairings.filter((p) => p.event_id === event.id)

    for (const pairing of eventPairings) {
      // Bye: team_b_id = null — no points either way (architecture.md §3.1)
      if (!pairing.team_b_id) continue

      const teamA = eventTeamMap.get(pairing.team_a_id)
      const teamB = eventTeamMap.get(pairing.team_b_id)
      if (!teamA || !teamB) continue

      const stIdA = teamA.season_team_id as string | null
      const stIdB = teamB.season_team_id as string | null
      const aNoShow = teamA.no_show as boolean
      const bNoShow = teamB.no_show as boolean

      // No-show handling (architecture.md §3.1)
      if (aNoShow || bNoShow) {
        // Both absent → treat as voided regardless of rule
        if (aNoShow && bNoShow) continue

        // Present team gets credit for playing
        if (!aNoShow && stIdA) standingsPlayed.set(stIdA, (standingsPlayed.get(stIdA) ?? 0) + 1)
        if (!bNoShow && stIdB) standingsPlayed.set(stIdB, (standingsPlayed.get(stIdB) ?? 0) + 1)

        if (noShowRule === 'forfeit_full_points') {
          // Opponent's full points = 1 × holes in play
          if (aNoShow && stIdB)
            standingsPoints.set(stIdB, (standingsPoints.get(stIdB) ?? 0) + totalHoles)
          if (bNoShow && stIdA)
            standingsPoints.set(stIdA, (standingsPoints.get(stIdA) ?? 0) + totalHoles)
        }
        // 'voided' → no points; eventsPlayed still incremented for the present team
        continue
      }

      // Both teams present — count as played
      if (stIdA) standingsPlayed.set(stIdA, (standingsPlayed.get(stIdA) ?? 0) + 1)
      if (stIdB) standingsPlayed.set(stIdB, (standingsPlayed.get(stIdB) ?? 0) + 1)

      const membersA = membersByEventTeam.get(pairing.team_a_id) ?? []
      const membersB = membersByEventTeam.get(pairing.team_b_id) ?? []

      let pA = 0,
        pB = 0

      if (format === 'scramble') {
        // Team vs team per hole, gross only (no team handicap allowance in v1)
        for (const hole of holeRange) {
          const sA = scoresByTeam.get(pairing.team_a_id)?.get(hole) ?? null
          const sB = scoresByTeam.get(pairing.team_b_id)?.get(hole) ?? null
          const [hA, hB] = holePoints(sA, sB)
          pA += hA
          pB += hB
        }
      } else if (format === 'best_ball') {
        // Team hole score = min of individual scores (architecture.md §3.3 / tech-ref §5)
        for (const hole of holeRange) {
          const scA = membersA
            .map((uid) => playerHoleScore(uid, hole, basis, scoresByUser, chpMap, siMap))
            .filter((s): s is number => s !== null)
          const scB = membersB
            .map((uid) => playerHoleScore(uid, hole, basis, scoresByUser, chpMap, siMap))
            .filter((s): s is number => s !== null)
          const sA = scA.length > 0 ? Math.min(...scA) : null
          const sB = scB.length > 0 ? Math.min(...scB) : null
          const [hA, hB] = holePoints(sA, sB)
          pA += hA
          pB += hB
        }
      } else if (format === 'team_stroke' && teamStrokeBasis === 'combined') {
        // Sum of present players' scores per hole
        for (const hole of holeRange) {
          const scA = membersA
            .map((uid) => playerHoleScore(uid, hole, basis, scoresByUser, chpMap, siMap))
            .filter((s): s is number => s !== null)
          const scB = membersB
            .map((uid) => playerHoleScore(uid, hole, basis, scoresByUser, chpMap, siMap))
            .filter((s): s is number => s !== null)
          const sA = scA.length > 0 ? scA.reduce((a, b) => a + b, 0) : null
          const sB = scB.length > 0 ? scB.reduce((a, b) => a + b, 0) : null
          const [hA, hB] = holePoints(sA, sB)
          pA += hA
          pB += hB
        }
      } else if (format === 'team_stroke' && teamStrokeBasis === 'matched') {
        // Pair by creation order, score 1v1 per matchup slot (tech-ref §5 computeTeamStrokePairing)
        const pairCount = Math.min(membersA.length, membersB.length)
        for (let i = 0; i < pairCount; i++) {
          const uidA = membersA[i]
          const uidB = membersB[i]
          for (const hole of holeRange) {
            const sA = playerHoleScore(uidA, hole, basis, scoresByUser, chpMap, siMap)
            const sB = playerHoleScore(uidB, hole, basis, scoresByUser, chpMap, siMap)
            const [hA, hB] = holePoints(sA, sB)
            pA += hA
            pB += hB
          }
        }
        // Unmatched players (short-handed) — apply short_handed_points_rule (hard rule 56)
        const unmatchedA = membersA.length - membersB.length
        const unmatchedB = membersB.length - membersA.length
        if (shortHandedRule === 'forfeit_missing_slot') {
          if (unmatchedA > 0) pA += unmatchedA * totalHoles
          if (unmatchedB > 0) pB += unmatchedB * totalHoles
        }
      } else {
        // individual_stroke (team_size=1, one member per side)
        for (const hole of holeRange) {
          const uidA = membersA[0]
          const uidB = membersB[0]
          const sA = uidA
            ? playerHoleScore(uidA, hole, basis, scoresByUser, chpMap, siMap)
            : null
          const sB = uidB
            ? playerHoleScore(uidB, hole, basis, scoresByUser, chpMap, siMap)
            : null
          const [hA, hB] = holePoints(sA, sB)
          pA += hA
          pB += hB
        }
      }

      if (stIdA) standingsPoints.set(stIdA, (standingsPoints.get(stIdA) ?? 0) + pA)
      if (stIdB) standingsPoints.set(stIdB, (standingsPoints.get(stIdB) ?? 0) + pB)
    }
  }

  // ============================================================
  // Build standings rows
  // ============================================================
  const rows: StandingsRow[] = seasonTeams.map((st) => {
    const memberIds = membersBySeasonTeam.get(st.id) ?? []
    const memberNames = memberIds.map((uid) => userNameMap.get(uid) ?? '').filter(Boolean)

    // For 1-person teams (individual_stroke leagues), use the player name as the label
    const teamLabel =
      memberIds.length === 1 && memberNames[0]
        ? memberNames[0]
        : (st.name as string | null) || `Team ${st.team_number}`

    return {
      seasonTeamId: st.id,
      teamLabel,
      memberNames: memberIds.length === 1 ? [] : memberNames,
      totalPoints: standingsPoints.get(st.id) ?? 0,
      eventsPlayed: standingsPlayed.get(st.id) ?? 0,
      back: null,
    }
  })

  // Sort descending by points
  rows.sort((a, b) => b.totalPoints - a.totalPoints)

  // Compute back from leader
  const leader = rows[0]?.totalPoints ?? 0
  for (const row of rows) {
    row.back = row.totalPoints === leader ? null : +(leader - row.totalPoints).toFixed(1)
  }

  return rows
}
