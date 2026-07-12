import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import LockButton from './_components/lock-button'
import { generatePairingsAction } from './actions'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string; eventId: string }>
}

function formatTime(timeStr: string): string {
  const parts = timeStr.split(':')
  const h = parseInt(parts[0], 10)
  const m = parseInt(parts[1], 10)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const displayH = h % 12 === 0 ? 12 : h % 12
  return `${displayH}:${String(m).padStart(2, '0')} ${ampm}`
}

export default async function PairingsPage({ params }: Props) {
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
  const isAdmin = membership.role === 'admin'

  const service = createServiceClient()

  const { data: event } = await service
    .from('events')
    .select('id, event_number, date, format, team_size, season_id, tee_time_start, tee_time_interval_minutes')
    .eq('id', eventId)
    .single()

  if (!event || event.season_id !== seasonId) redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}`)

  // Fetch season_teams to check if any exist
  const { data: seasonTeams } = await service
    .from('season_teams')
    .select('id')
    .eq('season_id', seasonId)

  const hasSeasonTeams = (seasonTeams?.length ?? 0) > 0

  // Fetch event_teams with their season team names
  const { data: eventTeams } = await service
    .from('event_teams')
    .select('id, no_show, season_team_id, season_teams(team_number, name)')
    .eq('event_id', eventId)

  // Build a display label map: event_team.id → label string
  const teamLabelMap = new Map<string, string>()
  for (const et of eventTeams ?? []) {
    const st = et.season_teams as unknown as { team_number: number; name: string | null } | null
    const label = st
      ? `Team ${st.team_number}${st.name ? ` — ${st.name}` : ''}`
      : 'Unknown Team'
    teamLabelMap.set(et.id, label)
  }

  // Fetch pairings ordered by slot
  const { data: pairings } = await service
    .from('event_pairings')
    .select('id, tee_time, tee_time_slot_index, locked, team_a_id, team_b_id')
    .eq('event_id', eventId)
    .order('tee_time_slot_index')

  const hasPairings = (pairings?.length ?? 0) > 0
  const backHref = `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}`

  const FORMAT_LABELS: Record<string, string> = {
    individual_stroke: 'Individual stroke',
    team_stroke: 'Team stroke',
    scramble: 'Scramble',
    best_ball: 'Best ball',
  }

  return (
    <div>
      <div className="mb-6">
        <div className="flex items-center justify-between">
          <Link
            href={backHref}
            className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
          >
            ← Event #{event.event_number}
          </Link>
          <Link
            href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/leaderboard`}
            className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900"
          >
            Leaderboard →
          </Link>
        </div>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Pairings</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          {event.date} · {FORMAT_LABELS[event.format as string] ?? event.format} ·{' '}
          {event.team_size > 1 ? `${event.team_size}-player teams` : 'individual'}
        </p>
      </div>

      {/* No season teams set up yet */}
      {!hasSeasonTeams && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-800">
          No season teams have been created yet.{' '}
          <Link
            href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/teams`}
            className="underline underline-offset-2 font-medium"
          >
            Set up teams
          </Link>{' '}
          before generating pairings.
        </div>
      )}

      {/* Generate / Regenerate buttons (admin only) */}
      {isAdmin && hasSeasonTeams && (
        <div className="mb-5 flex items-center gap-3">
          <form action={generatePairingsAction}>
            <input type="hidden" name="event_id" value={eventId} />
            <input type="hidden" name="season_id" value={seasonId} />
            <input type="hidden" name="league_id" value={leagueId} />
            <button
              type="submit"
              className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
            >
              {hasPairings ? 'Regenerate unlocked pairings' : 'Generate pairings'}
            </button>
          </form>
          {hasPairings && (
            <p className="text-xs text-zinc-400">Locked pairings will not be changed.</p>
          )}
        </div>
      )}

      {/* Pairings table */}
      {hasPairings ? (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50">
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Tee time</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Team A</th>
                <th className="px-3 py-3 text-center font-medium text-zinc-400 text-xs">vs</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Team B</th>
                <th className="px-4 py-3 w-28" />
                {isAdmin && (
                  <th className="px-4 py-3 text-right font-medium text-zinc-600 w-16">Lock</th>
                )}
              </tr>
            </thead>
            <tbody>
              {(pairings ?? []).map((p) => {
                const labelA = teamLabelMap.get(p.team_a_id) ?? 'Unknown'
                const labelB = p.team_b_id ? (teamLabelMap.get(p.team_b_id) ?? 'Unknown') : 'BYE'
                return (
                  <tr
                    key={p.id}
                    className={cn(
                      'border-b border-zinc-100 last:border-0',
                      p.locked && 'bg-blue-50/50',
                    )}
                  >
                    <td className="px-4 py-3 text-zinc-600 tabular-nums">
                      {formatTime(p.tee_time)}
                    </td>
                    <td className="px-4 py-3 text-zinc-900 font-medium">{labelA}</td>
                    <td className="px-3 py-3 text-center text-zinc-400 text-xs">vs</td>
                    <td className={cn('px-4 py-3', p.team_b_id ? 'text-zinc-900 font-medium' : 'text-zinc-400 italic')}>
                      {labelB}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/score-entry/${p.id}`}
                        className="text-xs text-zinc-500 underline underline-offset-2 hover:text-zinc-800"
                      >
                        Enter scores
                      </Link>
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3 text-right">
                        <LockButton
                          pairingId={p.id}
                          eventId={eventId}
                          seasonId={seasonId}
                          leagueId={leagueId}
                          locked={p.locked}
                        />
                      </td>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        hasSeasonTeams && (
          <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg">
            <p className="text-sm text-zinc-400">
              {isAdmin
                ? 'No pairings yet. Click "Generate pairings" to create them.'
                : 'No pairings have been generated yet.'}
            </p>
          </div>
        )
      )}
    </div>
  )
}
