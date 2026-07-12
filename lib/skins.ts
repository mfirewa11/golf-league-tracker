import 'server-only'
import { createServiceClient } from '@/lib/supabase/server'
import { courseHandicap } from '@/lib/handicap'

// ============================================================
// Private helper
// ============================================================

function strokesReceivedOnHole(ch: number, si: number): number {
  let s = 0
  if (si <= ch) s++
  if (ch > 18 && si <= ch - 18) s++
  return s
}

// ============================================================
// Main export
// ============================================================

/**
 * Compute and persist skins results + ledger payouts for an event.
 *
 * Idempotent: skins_results rows are upserted on UNIQUE(event_id, hole_number, basis).
 * Existing skins_payout ledger entries for this event are deleted before re-inserting,
 * so repeated calls never produce duplicate payouts.
 *
 * No-ops silently when skins_enabled = false.
 */
export async function computeAndPersistSkins(
  eventId: string,
  leagueId: string,
): Promise<void> {
  const service = createServiceClient()

  // 1. Load event — bail early if skins are off
  const { data: event } = await service
    .from('events')
    .select(
      'skins_enabled, skins_basis, skins_tie_rule, skins_buyin_amount, holes_played, start_hole, course_tee_id',
    )
    .eq('id', eventId)
    .single()
  if (!event || !event.skins_enabled) return

  const skinsBasis = event.skins_basis as string
  const tieRule = event.skins_tie_rule as string
  const buyinAmount = event.skins_buyin_amount as number
  const holesPlayed = event.holes_played as number
  const startHole = event.start_hole as number

  // 2. Holes in play — inclusive range (hard rule 37)
  const holeRange: number[] = []
  for (let h = startHole; h <= (holesPlayed === 18 ? 18 : startHole + 8); h++) {
    holeRange.push(h)
  }

  // 3. Course tee + holes (for net scores and ratingForEvent slope selection)
  const { data: tee } = await service
    .from('course_tees')
    .select('slope_rating, front9_slope_rating, back9_slope_rating')
    .eq('id', event.course_tee_id)
    .single()

  const { data: holesRaw } = await service
    .from('course_holes')
    .select('hole_number, stroke_index')
    .eq('course_tee_id', event.course_tee_id)
  const allHoles = holesRaw ?? []
  const is9HoleCourse = allHoles.length <= 9

  // ratingForEvent slope selection (technical-reference §5)
  const slope = (() => {
    if (holesPlayed === 18) return tee?.slope_rating ?? 113
    if (is9HoleCourse) return tee?.slope_rating ?? 113
    if (startHole === 1) return (tee?.front9_slope_rating ?? tee?.slope_rating) ?? 113
    return (tee?.back9_slope_rating ?? tee?.slope_rating) ?? 113
  })()

  const siMap = new Map(allHoles.map((h) => [h.hole_number, h.stroke_index as number]))

  // 4. Event teams + member lists (needed for team-basis payout split per hard rule 63)
  const { data: eventTeamsRaw } = await service
    .from('event_teams')
    .select('id')
    .eq('event_id', eventId)
  const eventTeamIds = (eventTeamsRaw ?? []).map((t) => t.id)
  const DUMMY = '00000000-0000-0000-0000-000000000000'

  const { data: etMembersRaw } = await service
    .from('event_team_members')
    .select('event_team_id, user_id')
    .in('event_team_id', eventTeamIds.length > 0 ? eventTeamIds : [DUMMY])
  const etMembers = etMembersRaw ?? []

  const membersByTeam = new Map<string, string[]>()
  for (const m of etMembers) {
    const list = membersByTeam.get(m.event_team_id) ?? []
    list.push(m.user_id)
    membersByTeam.set(m.event_team_id, list)
  }

  // 5. Course Handicap per player (for net basis scoring)
  const allUserIds = [...new Set(etMembers.map((m) => m.user_id))]
  const { data: membershipsRaw } = await service
    .from('league_memberships')
    .select('user_id, league_handicap_index')
    .eq('league_id', leagueId)
    .in('user_id', allUserIds.length > 0 ? allUserIds : [DUMMY])

  const chpMap = new Map<string, number>()
  for (const m of membershipsRaw ?? []) {
    chpMap.set(
      m.user_id,
      courseHandicap((m.league_handicap_index as number | null) ?? 0, slope),
    )
  }

  // 6. Live hole scores — liveScoreRows filter: is_ghost=false, is_superseded=false (hard rules 16, 40, 55)
  const { data: holeScoresRaw } = await service
    .from('hole_scores')
    .select('user_id, event_team_id, hole_number, strokes')
    .eq('event_id', eventId)
    .eq('is_ghost', false)
    .eq('is_superseded', false)
  const holeScores = holeScoresRaw ?? []

  // 7. Delete existing skins ledger entries before re-inserting — prevents duplicate payouts on recalc
  await service
    .from('ledger_entries')
    .delete()
    .eq('league_id', leagueId)
    .eq('event_id', eventId)
    .eq('type', 'skins_payout')

  // 8. Run engine per basis
  // skins_basis='both' → run gross + net independently (hard rule 39)
  // 'both' NEVER appears on skins_results rows; each result row gets its specific basis tag
  const basesToRun: Array<'gross' | 'net' | 'team'> =
    skinsBasis === 'both'
      ? ['gross', 'net']
      : skinsBasis === 'team'
        ? ['team']
        : skinsBasis === 'gross'
          ? ['gross']
          : ['net']

  for (const basis of basesToRun) {
    await runSkinsForBasis({
      service,
      eventId,
      leagueId,
      holeRange,
      holeScores,
      basis,
      tieRule,
      buyinAmount,
      membersByTeam,
      chpMap,
      siMap,
    })
  }
}

// ============================================================
// Per-basis engine
// ============================================================

type HoleScoreRow = {
  user_id: string | null
  event_team_id: string | null
  hole_number: number
  strokes: number
}

async function runSkinsForBasis({
  service,
  eventId,
  leagueId,
  holeRange,
  holeScores,
  basis,
  tieRule,
  buyinAmount,
  membersByTeam,
  chpMap,
  siMap,
}: {
  service: ReturnType<typeof createServiceClient>
  eventId: string
  leagueId: string
  holeRange: number[]
  holeScores: HoleScoreRow[]
  basis: 'gross' | 'net' | 'team'
  tieRule: string
  buyinAmount: number
  membersByTeam: Map<string, string[]>
  chpMap: Map<string, number>
  siMap: Map<number, number>
}): Promise<void> {
  // Running carry count — built sequentially so payout multiplier is always correct (hard rule 57)
  let runningCarryCount = 0

  for (const hole of holeRange) {
    const holeRows = holeScores.filter((s) => s.hole_number === hole)

    // Build score map: key = entity id (user_id or event_team_id), value = score for this basis
    const scores = new Map<string, number>()

    if (basis === 'team') {
      // Scramble: event_team_id rows where user_id IS NULL (per the hole_scores write pattern)
      for (const s of holeRows) {
        if (s.event_team_id && !s.user_id) {
          scores.set(s.event_team_id, s.strokes)
        }
      }
    } else {
      // Individual gross or net — keyed by user_id
      for (const s of holeRows) {
        if (!s.user_id) continue
        if (basis === 'gross') {
          scores.set(s.user_id, s.strokes)
        } else {
          const chp = chpMap.get(s.user_id) ?? 0
          const si = siMap.get(hole)
          const net =
            si !== undefined ? s.strokes - strokesReceivedOnHole(chp, si) : s.strokes
          scores.set(s.user_id, net)
        }
      }
    }

    // No scores yet for this hole — skip; partial results stay clean until all rounds are in
    if (scores.size === 0) continue

    const minScore = Math.min(...scores.values())
    const winners = [...scores.entries()]
      .filter(([, v]) => v === minScore)
      .map(([k]) => k)

    if (winners.length === 1) {
      const winnerId = winners[0]
      const isTeam = basis === 'team'
      const totalPayout = buyinAmount * (runningCarryCount + 1)
      const note =
        runningCarryCount > 0 ? `Includes ${runningCarryCount} carried hole(s)` : null

      // Upsert the win row (hard rule 39 — must use ON CONFLICT, not plain insert)
      await service.from('skins_results').upsert(
        {
          event_id: eventId,
          hole_number: hole,
          basis,
          winning_user_id: isTeam ? null : winnerId,
          winning_team_id: isTeam ? winnerId : null,
          carried_over: false,
          carry_over_count: runningCarryCount,
        },
        { onConflict: 'event_id,hole_number,basis' },
      )

      // Write ledger entry/entries
      if (isTeam) {
        // Split equally among team members; round down to nearest cent (hard rule 63)
        const members = membersByTeam.get(winnerId) ?? []
        if (members.length > 0) {
          const splitAmount = Math.floor((totalPayout / members.length) * 100) / 100
          for (const userId of members) {
            await service.from('ledger_entries').insert({
              league_id: leagueId,
              user_id: userId,
              event_id: eventId,
              type: 'skins_payout',
              amount: splitAmount,
              note,
            })
          }
        }
      } else {
        await service.from('ledger_entries').insert({
          league_id: leagueId,
          user_id: winnerId,
          event_id: eventId,
          type: 'skins_payout',
          amount: totalPayout,
          note,
        })
      }

      runningCarryCount = 0
    } else {
      // Tie — apply skins_tie_rule (hard rule 57)
      if (tieRule === 'carry_over') {
        // Pot rolls to next hole — increment running count
        runningCarryCount++
        await service.from('skins_results').upsert(
          {
            event_id: eventId,
            hole_number: hole,
            basis,
            winning_user_id: null,
            winning_team_id: null,
            carried_over: true,
            carry_over_count: runningCarryCount,
          },
          { onConflict: 'event_id,hole_number,basis' },
        )
      } else {
        // void_hole — pot is simply lost; carry count resets to 0 (NOT rolled forward)
        runningCarryCount = 0
        await service.from('skins_results').upsert(
          {
            event_id: eventId,
            hole_number: hole,
            basis,
            winning_user_id: null,
            winning_team_id: null,
            carried_over: false,
            carry_over_count: 0,
          },
          { onConflict: 'event_id,hole_number,basis' },
        )
      }
    }
  }
}
