import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import EventForm, { type CourseTee, type EventDefaultValues } from '@/components/events/event-form'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string; eventId: string }>
}

const FORMAT_LABELS: Record<string, string> = {
  individual_stroke: 'Individual stroke',
  team_stroke: 'Team stroke',
  scramble: 'Scramble',
  best_ball: 'Best ball',
}

export default async function EventDetailPage({ params }: Props) {
  const { leagueId, seasonId, eventId } = await params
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

  // Fetch event
  const { data: event } = await supabase
    .from('events')
    .select('*, course_tees(name, courses(name))')
    .eq('id', eventId)
    .single()

  if (!event) redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}`)

  const tee = event.course_tees as unknown as { name: string; courses: { name: string } | null } | null
  const backHref = `/dashboard/leagues/${leagueId}/seasons/${seasonId}`

  // Count open conflicts — admins see a badge so they know to act
  const { count: openConflictCount } = await supabase
    .from('score_conflicts')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', eventId)
    .eq('status', 'open')
  const conflictCount = openConflictCount ?? 0

  // Admin sees edit form; members see a read view
  if (!isAdmin) {
    return (
      <div className="max-w-2xl">
        <div className="mb-6">
          <Link href={backHref} className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
            ← Season
          </Link>
          <h1 className="text-xl font-semibold text-zinc-900 mt-2">
            Event #{event.event_number}
          </h1>
        </div>
        <div className="mb-4 flex flex-wrap gap-4">
          <Link
            href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/pairings`}
            className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900"
          >
            View pairings →
          </Link>
          <Link
            href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/leaderboard`}
            className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900"
          >
            Leaderboard →
          </Link>
          {event.skins_enabled && (
            <Link
              href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/skins`}
              className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900"
            >
              Skins →
            </Link>
          )}
        </div>
        {conflictCount > 0 && (
          <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-700">
            {conflictCount} open score conflict{conflictCount !== 1 ? 's' : ''} — contact your league admin to resolve.
          </div>
        )}
        <EventSummary event={event} teeName={tee ? `${tee.courses?.name ?? ''} — ${tee.name}` : '—'} />
      </div>
    )
  }

  // Fetch course tees for the edit form
  const { data: teeRows } = await supabase
    .from('course_tees')
    .select('id, name, course:courses(name)')
    .order('name', { ascending: true })

  const courseTees: CourseTee[] = (teeRows ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    course_name: (t.course as unknown as { name: string } | null)?.name ?? 'Unknown course',
  }))

  const defaultValues: EventDefaultValues = {
    event_number: event.event_number,
    date: event.date,
    course_tee_id: event.course_tee_id,
    holes_played: event.holes_played,
    start_hole: event.start_hole,
    format: event.format,
    team_size: event.team_size,
    team_stroke_basis: event.team_stroke_basis,
    counts_toward_handicap: event.counts_toward_handicap,
    sub_scoring_rule: event.sub_scoring_rule,
    ghost_rule: event.ghost_rule,
    ghost_penalty_formula: event.ghost_penalty_formula ?? undefined,
    ghost_penalty_custom_value: event.ghost_penalty_custom_value ?? undefined,
    short_handed_points_rule: event.short_handed_points_rule,
    team_no_show_rule: event.team_no_show_rule,
    skins_enabled: event.skins_enabled,
    skins_buyin_amount: event.skins_buyin_amount ?? undefined,
    skins_basis: event.skins_basis ?? undefined,
    skins_tie_rule: event.skins_tie_rule ?? undefined,
    points_scoring_basis: event.points_scoring_basis,
    tee_time_start: event.tee_time_start,
    tee_time_interval_minutes: event.tee_time_interval_minutes,
  }

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <Link href={backHref} className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
          ← Season
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-2">
          Event #{event.event_number} — {event.date}
        </h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          {FORMAT_LABELS[event.format as string] ?? event.format} · {event.holes_played} holes
        </p>
      </div>

      <div className="mb-4 flex flex-wrap gap-4">
        <Link
          href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/pairings`}
          className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900"
        >
          View / manage pairings →
        </Link>
        <Link
          href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/leaderboard`}
          className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900"
        >
          Leaderboard →
        </Link>
        {event.skins_enabled && (
          <Link
            href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/skins`}
            className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900"
          >
            Skins →
          </Link>
        )}
        <Link
          href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/conflicts`}
          className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900 inline-flex items-center gap-1.5"
        >
          Score conflicts
          {conflictCount > 0 && (
            <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 text-xs font-semibold rounded-full bg-red-500 text-white">
              {conflictCount}
            </span>
          )}
          →
        </Link>
      </div>

      <EventForm
        seasonId={seasonId}
        leagueId={leagueId}
        eventId={eventId}
        courseTees={courseTees}
        defaultValues={defaultValues}
        backHref={backHref}
      />
    </div>
  )
}

function EventSummary({ event, teeName }: { event: Record<string, unknown>; teeName: string }) {
  const rows: { label: string; value: string | number | boolean }[] = [
    { label: 'Date', value: event.date as string },
    { label: 'Course & tee', value: teeName },
    { label: 'Format', value: FORMAT_LABELS[event.format as string] ?? (event.format as string) },
    { label: 'Holes', value: event.holes_played as number },
    { label: 'Start hole', value: event.start_hole as number },
    { label: 'Team size', value: event.team_size as number },
    { label: 'Tee time start', value: event.tee_time_start as string },
    { label: 'Tee time interval', value: `${event.tee_time_interval_minutes as number} min` },
    { label: 'Points basis', value: event.points_scoring_basis as string },
    { label: 'Skins', value: event.skins_enabled ? 'Enabled' : 'Disabled' },
  ]

  return (
    <dl className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white overflow-hidden">
      {rows.map(({ label, value }) => (
        <div key={label} className="flex px-4 py-3">
          <dt className="w-48 shrink-0 text-sm text-zinc-500">{label}</dt>
          <dd className="text-sm text-zinc-900">{String(value)}</dd>
        </div>
      ))}
    </dl>
  )
}
