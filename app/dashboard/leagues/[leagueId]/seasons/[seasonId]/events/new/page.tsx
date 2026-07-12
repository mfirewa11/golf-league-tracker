import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import EventForm, { type CourseTee, type EventDefaultValues } from '@/components/events/event-form'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string }>
}

export default async function NewEventPage({ params }: Props) {
  const { leagueId, seasonId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  // Verify admin access
  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'admin') redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}`)

  // Verify season belongs to this league
  const { data: season } = await supabase
    .from('seasons')
    .select('id, name, league_id')
    .eq('id', seasonId)
    .single()

  if (!season || season.league_id !== leagueId) redirect(`/dashboard/leagues/${leagueId}`)

  // Fetch available course tees (user's own courses via RLS owner policy)
  const { data: teeRows } = await supabase
    .from('course_tees')
    .select('id, name, course:courses(name)')
    .order('name', { ascending: true })

  const courseTees: CourseTee[] = (teeRows ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    course_name: (t.course as unknown as { name: string } | null)?.name ?? 'Unknown course',
  }))

  // Next event number for this season
  const { data: lastEvent } = await supabase
    .from('events')
    .select('event_number')
    .eq('season_id', seasonId)
    .order('event_number', { ascending: false })
    .limit(1)
    .maybeSingle()

  const nextEventNumber = (lastEvent?.event_number ?? 0) + 1

  // Pre-fill from most recent event in this season
  let defaultValues: EventDefaultValues = { event_number: nextEventNumber }
  if (lastEvent) {
    const { data: prev } = await supabase
      .from('events')
      .select('*')
      .eq('season_id', seasonId)
      .order('event_number', { ascending: false })
      .limit(1)
      .single()

    if (prev) {
      defaultValues = {
        event_number: nextEventNumber,
        course_tee_id: prev.course_tee_id,
        holes_played: prev.holes_played,
        start_hole: prev.start_hole,
        format: prev.format,
        team_size: prev.team_size,
        team_stroke_basis: prev.team_stroke_basis,
        counts_toward_handicap: prev.counts_toward_handicap,
        sub_scoring_rule: prev.sub_scoring_rule,
        ghost_rule: prev.ghost_rule,
        ghost_penalty_formula: prev.ghost_penalty_formula ?? undefined,
        ghost_penalty_custom_value: prev.ghost_penalty_custom_value ?? undefined,
        short_handed_points_rule: prev.short_handed_points_rule,
        team_no_show_rule: prev.team_no_show_rule,
        skins_enabled: prev.skins_enabled,
        skins_buyin_amount: prev.skins_buyin_amount ?? undefined,
        skins_basis: prev.skins_basis ?? undefined,
        skins_tie_rule: prev.skins_tie_rule ?? undefined,
        points_scoring_basis: prev.points_scoring_basis,
        tee_time_start: prev.tee_time_start,
        tee_time_interval_minutes: prev.tee_time_interval_minutes,
      }
    }
  }

  const backHref = `/dashboard/leagues/${leagueId}/seasons/${seasonId}`

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <Link href={backHref} className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
          ← {season.name}
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-2">
          Schedule event #{nextEventNumber}
        </h1>
      </div>

      <EventForm
        seasonId={seasonId}
        leagueId={leagueId}
        courseTees={courseTees}
        defaultValues={defaultValues}
        backHref={backHref}
      />
    </div>
  )
}
