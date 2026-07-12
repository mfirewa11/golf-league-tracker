import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string }>
}

const FORMAT_LABELS: Record<string, string> = {
  individual_stroke: 'Individual stroke',
  team_stroke: 'Team stroke',
  scramble: 'Scramble',
  best_ball: 'Best ball',
}

export default async function SeasonPage({ params }: Props) {
  const { leagueId, seasonId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  // Verify membership
  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()

  if (!membership) redirect('/dashboard')
  const isAdmin = membership.role === 'admin'

  // Fetch season
  const { data: season } = await supabase
    .from('seasons')
    .select('id, name, start_date, end_date, league_id')
    .eq('id', seasonId)
    .single()

  if (!season || season.league_id !== leagueId) redirect(`/dashboard/leagues/${leagueId}`)

  // Fetch events for this season
  const { data: events } = await supabase
    .from('events')
    .select('id, event_number, date, format, holes_played, course_tee_id, course_tees(name, courses(name))')
    .eq('season_id', seasonId)
    .order('event_number', { ascending: true })

  return (
    <div>
      <div className="mb-6">
        <Link
          href={`/dashboard/leagues/${leagueId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {season.name.length > 0 ? 'League' : 'Back'}
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">{season.name}</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          {season.start_date}{season.end_date ? ` – ${season.end_date}` : ''}
        </p>
      </div>

      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-medium text-zinc-700">Events</h2>
        {isAdmin && (
          <Link
            href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/new`}
            className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
          >
            New Event
          </Link>
        )}
      </div>

      {!events?.length ? (
        <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No events yet.</p>
          {isAdmin && (
            <Link
              href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/new`}
              className="text-sm text-zinc-600 underline underline-offset-2 mt-1 inline-block"
            >
              Schedule the first event
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50">
                <th className="px-4 py-3 text-left font-medium text-zinc-600">#</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Date</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Format</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Holes</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Course</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const tee = e.course_tees as unknown as { name: string; courses: { name: string } | null } | null
                return (
                  <tr key={e.id} className="border-b border-zinc-100 last:border-0 hover:bg-zinc-50 transition-colors">
                    <td className="px-4 py-3">
                      <Link
                        href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${e.id}`}
                        className="font-medium text-zinc-900 hover:underline"
                      >
                        {e.event_number}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-zinc-600">{e.date}</td>
                    <td className="px-4 py-3 text-zinc-600">
                      {FORMAT_LABELS[e.format as string] ?? e.format}
                    </td>
                    <td className="px-4 py-3 text-zinc-600">{e.holes_played}</td>
                    <td className="px-4 py-3 text-zinc-500">
                      {tee ? `${tee.courses?.name ?? ''} — ${tee.name}` : '—'}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-8 pt-6 border-t border-zinc-200 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-medium text-zinc-700">Season Standings</h2>
          <p className="text-xs text-zinc-400 mt-0.5">Points accumulated across all events</p>
        </div>
        <Link
          href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/standings`}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
        >
          View standings
        </Link>
      </div>

      <div className="mt-4 pt-4 border-t border-zinc-200 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-medium text-zinc-700">Teams</h2>
          <p className="text-xs text-zinc-400 mt-0.5">Manage roster assignments for this season</p>
        </div>
        <Link
          href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/teams`}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
        >
          Manage teams
        </Link>
      </div>
    </div>
  )
}
