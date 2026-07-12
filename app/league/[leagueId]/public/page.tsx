import { notFound } from 'next/navigation'
import { createServiceClient } from '@/lib/supabase/server'
import { computeSeasonStandings } from '@/lib/points'

interface Props {
  params: Promise<{ leagueId: string }>
  searchParams: Promise<{ season?: string }>
}

export default async function PublicLeaguePage({ params, searchParams }: Props) {
  const { leagueId } = await params
  const { season: seasonParam } = await searchParams
  const service = createServiceClient()

  // League details
  const { data: league } = await service
    .from('leagues')
    .select('id, name')
    .eq('id', leagueId)
    .single()

  if (!league) notFound()

  // All seasons for this league (for the season picker)
  const { data: seasons } = await service
    .from('seasons')
    .select('id, name, start_date')
    .eq('league_id', leagueId)
    .order('start_date', { ascending: false })

  const seasonList = seasons ?? []

  // Resolve which season to show: ?season= param, else most recent
  const selectedSeasonId =
    (seasonParam && seasonList.some((s) => s.id === seasonParam) ? seasonParam : null) ??
    seasonList[0]?.id ??
    null

  const selectedSeason = seasonList.find((s) => s.id === selectedSeasonId) ?? null

  // Standings: use TypeScript engine (accurate for all formats)
  const standingsRows =
    selectedSeasonId ? await computeSeasonStandings(selectedSeasonId, leagueId) : []

  // Roster: use SECURITY DEFINER SQL function via service client
  type RosterRow = { display_name: string; team_name: string | null; handicap_index: number | null }
  const { data: rosterRaw } = selectedSeasonId
    ? await service.rpc('public_league_roster', {
        p_league_id: leagueId,
        p_season_id: selectedSeasonId,
      })
    : { data: null }

  const roster: RosterRow[] = (rosterRaw as RosterRow[] | null) ?? []

  return (
    <div className="min-h-screen bg-zinc-50">
      <div className="max-w-3xl mx-auto px-4 py-10">
        {/* Header */}
        <div className="mb-8">
          <h1 className="text-2xl font-bold text-zinc-900">{league.name}</h1>
          <p className="mt-1 text-sm text-zinc-500">Public league page</p>
        </div>

        {/* Season picker */}
        {seasonList.length > 1 && (
          <div className="mb-6 flex items-center gap-3">
            <span className="text-sm text-zinc-600">Season:</span>
            <div className="flex flex-wrap gap-2">
              {seasonList.map((s) => (
                <a
                  key={s.id}
                  href={`/league/${leagueId}/public?season=${s.id}`}
                  className={[
                    'px-3 py-1 rounded-full text-sm border transition-colors',
                    s.id === selectedSeasonId
                      ? 'bg-zinc-900 text-white border-zinc-900'
                      : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-400',
                  ].join(' ')}
                >
                  {s.name}
                </a>
              ))}
            </div>
          </div>
        )}

        {!selectedSeason ? (
          <div className="text-center py-16 text-zinc-400 text-sm">
            No seasons have been created for this league yet.
          </div>
        ) : (
          <div className="space-y-8">
            <h2 className="text-base font-semibold text-zinc-700">{selectedSeason.name}</h2>

            {/* Standings */}
            <section>
              <h3 className="text-sm font-medium text-zinc-500 uppercase tracking-wide mb-3">
                Standings
              </h3>
              {standingsRows.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-200 py-8 text-center text-sm text-zinc-400">
                  No standings data yet.
                </div>
              ) : (
                <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-zinc-100 bg-zinc-50">
                        <th className="px-4 py-3 text-left font-medium text-zinc-600 w-10">#</th>
                        <th className="px-4 py-3 text-left font-medium text-zinc-600">Team</th>
                        <th className="px-4 py-3 text-right font-medium text-zinc-600">Pts</th>
                        <th className="px-4 py-3 text-right font-medium text-zinc-600">Back</th>
                        <th className="px-4 py-3 text-right font-medium text-zinc-600">W</th>
                      </tr>
                    </thead>
                    <tbody>
                      {standingsRows.map((row, i) => (
                        <tr key={row.seasonTeamId} className="border-b border-zinc-100 last:border-0">
                          <td className="px-4 py-3 text-zinc-400">{i + 1}</td>
                          <td className="px-4 py-3 text-zinc-900">
                            <span className="font-medium">{row.teamLabel}</span>
                            {row.memberNames.length > 0 && (
                              <span className="ml-2 text-xs text-zinc-400">
                                {row.memberNames.join(' / ')}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right text-zinc-700 tabular-nums">
                            {row.totalPoints % 1 === 0
                              ? row.totalPoints.toFixed(0)
                              : row.totalPoints.toFixed(1)}
                          </td>
                          <td className="px-4 py-3 text-right text-zinc-400 tabular-nums">
                            {row.back === null ? '—' : `-${row.back}`}
                          </td>
                          <td className="px-4 py-3 text-right text-zinc-400 tabular-nums">
                            {row.eventsPlayed}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Roster */}
            <section>
              <h3 className="text-sm font-medium text-zinc-500 uppercase tracking-wide mb-3">
                Roster
              </h3>
              {roster.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-200 py-8 text-center text-sm text-zinc-400">
                  No roster data yet.
                </div>
              ) : (
                <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-zinc-100 bg-zinc-50">
                        <th className="px-4 py-3 text-left font-medium text-zinc-600">Player</th>
                        <th className="px-4 py-3 text-left font-medium text-zinc-600">Team</th>
                        <th className="px-4 py-3 text-right font-medium text-zinc-600">HCP</th>
                      </tr>
                    </thead>
                    <tbody>
                      {roster.map((r, i) => (
                        <tr key={i} className="border-b border-zinc-100 last:border-0">
                          <td className="px-4 py-3 text-zinc-900">{r.display_name}</td>
                          <td className="px-4 py-3 text-zinc-500">
                            {r.team_name ?? <span className="text-zinc-300">—</span>}
                          </td>
                          <td className="px-4 py-3 text-right text-zinc-500 tabular-nums">
                            {r.handicap_index != null ? r.handicap_index : <span className="text-zinc-300">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        <p className="mt-10 text-center text-xs text-zinc-300">
          Powered by YourLeagueApp
        </p>
      </div>
    </div>
  )
}
