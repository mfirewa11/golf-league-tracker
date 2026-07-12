import 'server-only'
import { createServiceClient } from '@/lib/supabase/server'

// ============================================================
// Pure calculation helpers (exported — used by leaderboard too)
// ============================================================

/** WHS Course Handicap: ROUND(Handicap Index × Slope / 113) */
export function courseHandicap(handicapIndex: number, slopeRating: number): number {
  return Math.round((handicapIndex * slopeRating) / 113)
}

/** ESC cap: max strokes per hole given Course Handicap and par */
export function escCap(ch: number, strokes: number, par: number): number {
  const maxScore =
    ch <= 9 ? par + 2 :
    ch <= 19 ? 7 :
    ch <= 29 ? 8 :
    ch <= 39 ? 9 : 10
  return Math.min(strokes, maxScore)
}

/** WHS handicap differential: (AGS - CR) * 113 / Slope */
export function handicapDifferential(
  adjustedGrossScore: number,
  courseRating: number,
  slopeRating: number,
): number {
  return (adjustedGrossScore - courseRating) * 113 / slopeRating
}

/**
 * Compute resulting handicap index from a pool of qualifying differentials.
 * Best 8 of up to 20, averaged, × 0.96, rounded to 1 decimal.
 * Matches the algorithm in the on_handicap_history_change DB trigger.
 */
export function computeIndexFromPool(diffs: number[]): number {
  if (diffs.length === 0) return 0
  const sorted = [...diffs].sort((a, b) => a - b)
  const best8 = sorted.slice(0, Math.min(8, sorted.length))
  const avg = best8.reduce((s, d) => s + d, 0) / best8.length
  return Math.round(avg * 0.96 * 10) / 10
}

// ============================================================
// Main engine — called after a round_submissions row is created
// ============================================================

/**
 * Compute and persist handicap history for one player after their round is submitted.
 *
 * scoringUserId   — whose hole_scores to read (who physically played the ball).
 * attributedUserId — whose handicap_history row to write; differs from scoringUserId
 *                    when sub_scoring_rule = 'counts_for_absent'.
 *
 * Returns silently on any guard condition (incomplete round, scramble, etc.).
 * Callers should .catch() so a computation failure never breaks the submission.
 */
export async function runHandicapEngine(
  leagueId: string,
  scoringUserId: string,
  attributedUserId: string,
  eventId: string,
): Promise<void> {
  const service = createServiceClient()

  // 1. Load event
  const { data: event } = await service
    .from('events')
    .select('counts_toward_handicap, holes_played, start_hole, course_tee_id')
    .eq('id', eventId)
    .single()
  if (!event) return

  const counted = event.counts_toward_handicap as boolean
  const holesPlayed = event.holes_played as number
  const startHole = event.start_hole as number

  // 2. Load course tee
  const { data: tee } = await service
    .from('course_tees')
    .select('course_rating, slope_rating, front9_course_rating, front9_slope_rating, back9_course_rating, back9_slope_rating')
    .eq('id', event.course_tee_id)
    .single()
  if (!tee) return

  // 3. Select the correct rating pair per ratingForEvent logic (architecture.md §3.2)
  const { count: teeHoleCount } = await service
    .from('course_holes')
    .select('id', { count: 'exact', head: true })
    .eq('course_tee_id', event.course_tee_id)

  let courseRating: number
  let slopeRating: number

  if (holesPlayed === 18) {
    courseRating = tee.course_rating
    slopeRating = tee.slope_rating
  } else if ((teeHoleCount ?? 0) <= 9) {
    // Dedicated 9-hole tee — only one rating exists
    courseRating = tee.course_rating
    slopeRating = tee.slope_rating
  } else if (startHole === 1) {
    courseRating = (tee.front9_course_rating as number | null) ?? tee.course_rating
    slopeRating = (tee.front9_slope_rating as number | null) ?? tee.slope_rating
  } else {
    courseRating = (tee.back9_course_rating as number | null) ?? tee.course_rating
    slopeRating = (tee.back9_slope_rating as number | null) ?? tee.slope_rating
  }

  // 4. Load course holes for par (holes in play — inclusive range per hard rule 37)
  const minHole = startHole
  const maxHole = holesPlayed === 18 ? 18 : startHole + 8

  const { data: courseHoles } = await service
    .from('course_holes')
    .select('hole_number, par')
    .eq('course_tee_id', event.course_tee_id)
    .gte('hole_number', minHole)
    .lte('hole_number', maxHole)
  if (!courseHoles?.length) return
  const parByHole = new Map(courseHoles.map((h) => [h.hole_number, h.par]))

  // 5. Load attributed player's current index for Course Handicap conversion
  const { data: mem } = await service
    .from('league_memberships')
    .select('league_handicap_index')
    .eq('league_id', leagueId)
    .eq('user_id', attributedUserId)
    .single()
  // New players with no index yet: default to 36 so ESC capping runs sensibly
  const currentIndex: number = (mem?.league_handicap_index as number | null) ?? 36.0

  // 6. Load hole scores for the player who physically played (live rows only)
  const { data: scores } = await service
    .from('hole_scores')
    .select('hole_number, strokes')
    .eq('event_id', eventId)
    .eq('user_id', scoringUserId)
    .gte('hole_number', minHole)
    .lte('hole_number', maxHole)
    .eq('is_ghost', false)
    .eq('is_superseded', false)
  // Guard: don't run on incomplete rounds
  if (!scores || scores.length < courseHoles.length) return

  // 7. ESC capping → adjusted gross score
  const ch = courseHandicap(currentIndex, slopeRating)
  let gross = 0
  let ags = 0
  for (const s of scores) {
    const par = parByHole.get(s.hole_number) ?? 4
    gross += s.strokes
    ags += escCap(ch, s.strokes, par)
  }

  // 8. Differential
  const diff = handicapDifferential(ags, courseRating, slopeRating)

  // 9. Persist — 9-hole combining vs. direct 18-hole insert
  if (holesPlayed === 9) {
    await process9HoleRound(
      leagueId, attributedUserId, eventId,
      diff, gross, ags, courseRating, slopeRating, counted,
    )
  } else {
    await persistHandicapHistory(
      service, leagueId, attributedUserId, eventId,
      gross, ags, courseRating, slopeRating, diff, counted,
    )
  }
}

// ============================================================
// 9-hole combining (simplified — architecture.md §3.2)
// ============================================================

async function process9HoleRound(
  leagueId: string,
  userId: string,
  eventId: string,
  diff: number,
  gross: number,
  ags: number,
  courseRating: number,
  slopeRating: number,
  counted: boolean,
): Promise<void> {
  const service = createServiceClient()

  const { data: pending } = await service
    .from('pending_nine_hole_differentials')
    .select('id, differential')
    .eq('league_id', leagueId)
    .eq('user_id', userId)
    .maybeSingle()

  if (pending) {
    // Combine both 9-hole differentials into one 18-hole-equivalent entry
    const combined = (pending.differential as number) + diff
    await persistHandicapHistory(
      service, leagueId, userId, eventId,
      gross, ags, courseRating, slopeRating, combined, counted,
    )
    await service.from('pending_nine_hole_differentials').delete().eq('id', pending.id)
  } else {
    // Store as pending — waits for the next 9-hole round to combine with
    await service.from('pending_nine_hole_differentials').upsert(
      { league_id: leagueId, user_id: userId, event_id: eventId, differential: diff },
      { onConflict: 'league_id,user_id' },
    )
  }
}

// ============================================================
// Write to handicap_history
// ============================================================

async function persistHandicapHistory(
  service: ReturnType<typeof createServiceClient>,
  leagueId: string,
  userId: string,
  eventId: string,
  grossScore: number,
  adjustedGrossScore: number,
  courseRating: number,
  slopeRating: number,
  diff: number,
  counted: boolean,
): Promise<void> {
  // Compute resulting_handicap_index using the same best-8-of-last-20 algorithm
  // as the on_handicap_history_change trigger, so the column is accurate at insert time.
  const { data: recent } = await service
    .from('handicap_history')
    .select('differential')
    .eq('league_id', leagueId)
    .eq('user_id', userId)
    .eq('counted_toward_handicap', true)
    .order('created_at', { ascending: false })
    .limit(19) // + new one = up to 20

  const existingDiffs = (recent ?? []).map((h) => h.differential as number)
  // Include the new diff only if this round counts toward handicap
  const pool = counted ? [diff, ...existingDiffs] : existingDiffs
  const resultingIndex = computeIndexFromPool(pool.slice(0, 20))

  await service.from('handicap_history').upsert(
    {
      league_id: leagueId,
      user_id: userId,
      event_id: eventId,
      gross_score: grossScore,
      adjusted_gross_score: adjustedGrossScore,
      course_rating: courseRating,
      slope_rating: slopeRating,
      differential: diff,
      counted_toward_handicap: counted,
      resulting_handicap_index: resultingIndex,
    },
    { onConflict: 'league_id,user_id,event_id' },
  )
  // on_handicap_history_change trigger fires here, keeping
  // league_memberships.league_handicap_index in sync automatically.
}
