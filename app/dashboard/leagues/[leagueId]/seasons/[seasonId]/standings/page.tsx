import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { computeSeasonStandings } from '@/lib/points'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string }>
}

function fmtPoints(n: number): string {
  // Show one decimal only when fractional (e.g. 92.5, not 92.0)
  return Number.isInteger(n) ? String(n) : n.toFixed(1)
}

export default async function StandingsPage({ params }: Props) {
  const { leagueId, seasonId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()
  if (!membership) redirect('/dashboard')

  // Fetch season name for the heading
  const { data: season } = await supabase
    .from('seasons')
    .select('name, league_id')
    .eq('id', seasonId)
    .single()
  if (!season || season.league_id !== leagueId) redirect(`/dashboard/leagues/${leagueId}`)

  const rows = await computeSeasonStandings(seasonId, leagueId)

  const backHref = `/dashboard/leagues/${leagueId}/seasons/${seasonId}`

  // Assign display ranks (ties share a rank)
  let rankCounter = 0
  let prevPts: number | null = null
  const ranks = rows.map((row) => {
    if (row.totalPoints !== prevPts) {
      rankCounter++
      prevPts = row.totalPoints
    }
    return rankCounter
  })

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <Link
          href={backHref}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {season.name}
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Season Standings</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          Points computed from all completed head-to-head pairings
        </p>
      </div>

      {rows.length === 0 ? (
        <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No standings data yet.</p>
          <p className="text-xs text-zinc-400 mt-1">
            Standings appear once events have pairings and submitted scores.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50">
                <th className="w-8 px-3 py-3 text-center text-xs font-medium text-zinc-500">#</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Team / Player</th>
                <th className="px-4 py-3 text-right font-medium text-zinc-600">Pts</th>
                <th className="px-4 py-3 text-right font-medium text-zinc-600">Back</th>
                <th className="px-4 py-3 text-right font-medium text-zinc-600">W</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.seasonTeamId} className="border-b border-zinc-100 last:border-0">
                  <td className="w-8 px-3 py-3 text-center text-xs text-zinc-400 tabular-nums">
                    {ranks[i]}
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-medium text-zinc-900">{row.teamLabel}</span>
                    {row.memberNames.length > 0 && (
                      <span className="block text-xs text-zinc-400 mt-0.5">
                        {row.memberNames.join(' · ')}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums font-semibold text-zinc-900">
                    {fmtPoints(row.totalPoints)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-zinc-500">
                    {row.back === null ? '—' : fmtPoints(row.back)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-zinc-500">
                    {row.eventsPlayed}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-right text-xs text-zinc-400">
        Column W = events with a scored opponent (excludes byes)
      </p>
    </div>
  )
}
