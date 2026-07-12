import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/server'
import ResolveForm from './_components/resolve-form'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string; eventId: string }>
}

export default async function ConflictsPage({ params }: Props) {
  const { leagueId, seasonId, eventId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'admin') {
    redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}`)
  }

  const service = createServiceClient()

  const { data: conflicts } = await service
    .from('score_conflicts')
    .select('id, hole_number, user_id, event_team_id, source_a_hole_score_id, source_b_hole_score_id')
    .eq('event_id', eventId)
    .eq('status', 'open')
    .order('hole_number', { ascending: true })

  const conflictList = conflicts ?? []

  // Two-query approach: load all referenced hole_scores then build a map
  const scoreIds = conflictList.flatMap((c) => [
    c.source_a_hole_score_id,
    c.source_b_hole_score_id,
  ])

  type ScoreEntry = { strokes: number; edited_at: string | null }
  const scoreMap = new Map<string, ScoreEntry>()

  if (scoreIds.length) {
    const { data: scoreRows } = await service
      .from('hole_scores')
      .select('id, strokes, edited_at')
      .in('id', scoreIds)
    for (const row of scoreRows ?? []) {
      scoreMap.set(row.id, { strokes: row.strokes as number, edited_at: row.edited_at as string | null })
    }
  }

  // Load display names for affected players (user_id is null for scramble team conflicts)
  const userIds = conflictList
    .filter((c) => c.user_id != null)
    .map((c) => c.user_id as string)

  const nameByUserId = new Map<string, string>()
  if (userIds.length) {
    const { data: userRows } = await service
      .from('users')
      .select('id, display_name')
      .in('id', userIds)
    for (const u of userRows ?? []) {
      nameByUserId.set(u.id, u.display_name as string)
    }
  }

  const backHref = `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}`

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <Link href={backHref} className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
          ← Event
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-2">Score conflicts</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Unresolved conflicts exclude that hole from standings until resolved.
        </p>
      </div>

      {conflictList.length === 0 ? (
        <div className="rounded-lg border border-dashed border-zinc-200 py-12 text-center">
          <p className="text-sm text-zinc-400">No open conflicts for this event.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {conflictList.map((conflict) => {
            const scoreA = scoreMap.get(conflict.source_a_hole_score_id)
            const scoreB = scoreMap.get(conflict.source_b_hole_score_id)
            const playerName = conflict.user_id
              ? (nameByUserId.get(conflict.user_id) ?? 'Unknown player')
              : 'Team'

            return (
              <div
                key={conflict.id}
                className="rounded-lg border border-zinc-200 bg-white overflow-hidden"
              >
                <div className="px-4 py-3 bg-zinc-50 border-b border-zinc-100 flex items-center justify-between">
                  <span className="text-sm font-medium text-zinc-700">
                    Hole {conflict.hole_number as number} — {playerName}
                  </span>
                  <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
                    Open
                  </span>
                </div>

                <div className="p-4 space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <ScoreCard
                      label="Source A"
                      strokes={scoreA?.strokes ?? null}
                      editedAt={scoreA?.edited_at ?? null}
                    />
                    <ScoreCard
                      label="Source B"
                      strokes={scoreB?.strokes ?? null}
                      editedAt={scoreB?.edited_at ?? null}
                    />
                  </div>

                  <ResolveForm
                    conflictId={conflict.id}
                    sourceAId={conflict.source_a_hole_score_id}
                    sourceBId={conflict.source_b_hole_score_id}
                    sourceAStrokes={scoreA?.strokes ?? null}
                    sourceBStrokes={scoreB?.strokes ?? null}
                    leagueId={leagueId}
                    seasonId={seasonId}
                    eventId={eventId}
                  />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

function ScoreCard({
  label,
  strokes,
  editedAt,
}: {
  label: string
  strokes: number | null
  editedAt: string | null
}) {
  return (
    <div className="rounded-md border border-zinc-100 bg-zinc-50 px-3 py-2">
      <p className="text-xs text-zinc-400 mb-1">{label}</p>
      <p className="text-2xl font-semibold text-zinc-900 tabular-nums">
        {strokes != null ? strokes : '—'}
      </p>
      {editedAt && (
        <p className="text-xs text-zinc-400 mt-1">
          {new Date(editedAt).toLocaleString()}
        </p>
      )}
    </div>
  )
}
