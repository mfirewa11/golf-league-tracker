import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import CalculateButton from './_components/calculate-button'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string; eventId: string }>
}

const BASIS_LABEL: Record<string, string> = {
  gross: 'Gross',
  net: 'Net',
  both: 'Gross & Net',
  team: 'Team (gross)',
}

const TIE_LABEL: Record<string, string> = {
  void_hole: 'Void hole',
  carry_over: 'Carry over',
}

function fmt(amount: number): string {
  return `$${amount.toFixed(2)}`
}

export default async function SkinsPage({ params }: Props) {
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

  // Load event
  const { data: event } = await service
    .from('events')
    .select(
      'id, event_number, date, format, holes_played, start_hole, season_id, skins_enabled, skins_basis, skins_tie_rule, skins_buyin_amount, course_tee_id',
    )
    .eq('id', eventId)
    .single()

  if (!event || event.season_id !== seasonId) {
    redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}`)
  }

  const backHref = `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}`

  if (!event.skins_enabled) {
    return (
      <div className="max-w-2xl">
        <div className="mb-6">
          <Link href={backHref} className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
            ← Event #{event.event_number}
          </Link>
          <h1 className="text-xl font-semibold text-zinc-900 mt-1">Skins</h1>
        </div>
        <p className="text-sm text-zinc-500">Skins are not enabled for this event.</p>
      </div>
    )
  }

  // Load course holes for par display
  const { data: holesRaw } = await service
    .from('course_holes')
    .select('hole_number, par')
    .eq('course_tee_id', event.course_tee_id)
  const parMap = new Map((holesRaw ?? []).map((h) => [h.hole_number as number, h.par as number]))

  // Load skins results
  const { data: skinsResultsRaw } = await service
    .from('skins_results')
    .select('hole_number, basis, winning_user_id, winning_team_id, carried_over, carry_over_count')
    .eq('event_id', eventId)
    .order('hole_number')
  const skinsResults = skinsResultsRaw ?? []

  // Load event teams for team-basis winner labels
  const { data: eventTeamsRaw } = await service
    .from('event_teams')
    .select('id, season_teams(team_number, name)')
    .eq('event_id', eventId)
  const eventTeams = eventTeamsRaw ?? []

  const teamLabelMap = new Map<string, string>()
  for (const et of eventTeams) {
    const st = et.season_teams as unknown as { team_number: number; name: string | null } | null
    teamLabelMap.set(et.id, st ? `Team ${st.team_number}${st.name ? ` — ${st.name}` : ''}` : 'Team')
  }

  // Collect user ids that appear as winners
  const winnerUserIds = [
    ...new Set(
      skinsResults.flatMap((r) => (r.winning_user_id ? [r.winning_user_id as string] : [])),
    ),
  ]
  const DUMMY = '00000000-0000-0000-0000-000000000000'
  const { data: usersRaw } = await service
    .from('users')
    .select('id, display_name')
    .in('id', winnerUserIds.length > 0 ? winnerUserIds : [DUMMY])
  const userNameMap = new Map(
    (usersRaw ?? []).map((u) => [u.id as string, u.display_name as string]),
  )

  // Load skins ledger entries for treasury summary
  const { data: ledgerRaw } = await service
    .from('ledger_entries')
    .select('user_id, amount')
    .eq('event_id', eventId)
    .eq('type', 'skins_payout')

  // Aggregate payouts per user (may have multiple rows if they won multiple skins)
  const payoutMap = new Map<string, number>()
  for (const entry of ledgerRaw ?? []) {
    const uid = entry.user_id as string
    payoutMap.set(uid, (payoutMap.get(uid) ?? 0) + (entry.amount as number))
  }

  // Load display names for payout users that might not be in winnerUserIds
  // (e.g. team-basis winners split among members)
  const payoutUserIds = [...payoutMap.keys()]
  const missingIds = payoutUserIds.filter((id) => !userNameMap.has(id))
  if (missingIds.length > 0) {
    const { data: extraUsers } = await service
      .from('users')
      .select('id, display_name')
      .in('id', missingIds)
    for (const u of extraUsers ?? []) {
      userNameMap.set(u.id as string, u.display_name as string)
    }
  }

  const skinsBasis = event.skins_basis as string
  const buyinAmount = event.skins_buyin_amount as number
  const hasResults = skinsResults.length > 0

  // Which basis columns to show (for skins_basis='both', show two sections)
  const basisSections: Array<'gross' | 'net' | 'team'> =
    skinsBasis === 'both'
      ? ['gross', 'net']
      : skinsBasis === 'team'
        ? ['team']
        : skinsBasis === 'gross'
          ? ['gross']
          : ['net']

  function winnerLabel(r: {
    winning_user_id: string | null
    winning_team_id: string | null
    carried_over: boolean
  }): string {
    if (r.carried_over) return '—'
    if (!r.winning_user_id && !r.winning_team_id) return 'Void'
    if (r.winning_user_id) return userNameMap.get(r.winning_user_id) ?? 'Unknown'
    if (r.winning_team_id) return teamLabelMap.get(r.winning_team_id) ?? 'Unknown team'
    return '—'
  }

  function rowNote(r: {
    carried_over: boolean
    carry_over_count: number
    winning_user_id: string | null
    winning_team_id: string | null
  }): string | null {
    if (r.carried_over) return 'Carried →'
    if (!r.winning_user_id && !r.winning_team_id) return 'Voided'
    if (r.carry_over_count > 0) return `+${r.carry_over_count} carried`
    return null
  }

  function holePayout(r: {
    winning_user_id: string | null
    winning_team_id: string | null
    carried_over: boolean
    carry_over_count: number
  }): string | null {
    if (r.carried_over || (!r.winning_user_id && !r.winning_team_id)) return null
    const total = buyinAmount * (r.carry_over_count + 1)
    return fmt(total)
  }

  // Holes in play
  const startHole = event.start_hole as number
  const holesPlayed = event.holes_played as number
  const holesInPlay: number[] = []
  for (let h = startHole; h <= (holesPlayed === 18 ? 18 : startHole + 8); h++) {
    holesInPlay.push(h)
  }

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <Link href={backHref} className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
          ← Event #{event.event_number}
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Skins</h1>
        <p className="text-sm text-zinc-400 mt-0.5">
          {event.date as string} · {BASIS_LABEL[skinsBasis] ?? skinsBasis} ·{' '}
          Buy-in {fmt(event.skins_buyin_amount as number)} · {TIE_LABEL[event.skins_tie_rule as string] ?? event.skins_tie_rule}
        </p>
      </div>

      {isAdmin && (
        <div className="mb-6">
          <CalculateButton
            eventId={eventId}
            leagueId={leagueId}
            seasonId={seasonId}
            hasResults={hasResults}
          />
          {!hasResults && (
            <p className="mt-2 text-xs text-zinc-400">
              Calculate once all rounds are submitted. Safe to recalculate after any score correction.
            </p>
          )}
        </div>
      )}

      {!hasResults ? (
        <div className="rounded-lg border border-dashed border-zinc-200 py-12 text-center">
          <p className="text-sm text-zinc-400">
            {isAdmin ? 'No skins results yet. Click "Calculate skins" above.' : 'Skins have not been calculated yet.'}
          </p>
        </div>
      ) : (
        <>
          {basisSections.map((basis) => {
            const basisRows = skinsResults.filter((r) => r.basis === basis)
            const basisLabel = basis === 'gross' ? 'Gross skins' : basis === 'net' ? 'Net skins' : 'Team skins'

            return (
              <div key={basis} className="mb-8">
                {basisSections.length > 1 && (
                  <h2 className="text-sm font-semibold text-zinc-700 uppercase tracking-wide mb-3">
                    {basisLabel}
                  </h2>
                )}
                <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-zinc-100 bg-zinc-50">
                        <th className="px-4 py-2.5 text-left font-medium text-zinc-600 w-16">Hole</th>
                        <th className="px-4 py-2.5 text-left font-medium text-zinc-600 w-12">Par</th>
                        <th className="px-4 py-2.5 text-left font-medium text-zinc-600">Winner</th>
                        <th className="px-4 py-2.5 text-right font-medium text-zinc-600 w-24">Payout</th>
                        <th className="px-4 py-2.5 text-left font-medium text-zinc-400 w-28 text-xs">Note</th>
                      </tr>
                    </thead>
                    <tbody>
                      {holesInPlay.map((hole) => {
                        const r = basisRows.find((x) => x.hole_number === hole)
                        if (!r) {
                          return (
                            <tr key={hole} className="border-b border-zinc-100 last:border-0">
                              <td className="px-4 py-2.5 text-zinc-500 tabular-nums">{hole}</td>
                              <td className="px-4 py-2.5 text-zinc-400">{parMap.get(hole) ?? '—'}</td>
                              <td className="px-4 py-2.5 text-zinc-300 italic">—</td>
                              <td className="px-4 py-2.5 text-right text-zinc-300">—</td>
                              <td className="px-4 py-2.5" />
                            </tr>
                          )
                        }
                        const isWin = !r.carried_over && (r.winning_user_id || r.winning_team_id)
                        const note = rowNote(r)
                        return (
                          <tr
                            key={hole}
                            className={`border-b border-zinc-100 last:border-0 ${isWin ? 'bg-emerald-50/40' : ''}`}
                          >
                            <td className="px-4 py-2.5 text-zinc-600 tabular-nums font-medium">{hole}</td>
                            <td className="px-4 py-2.5 text-zinc-400">{parMap.get(hole) ?? '—'}</td>
                            <td className={`px-4 py-2.5 ${isWin ? 'text-zinc-900 font-medium' : 'text-zinc-400 italic'}`}>
                              {winnerLabel(r)}
                            </td>
                            <td className={`px-4 py-2.5 text-right tabular-nums ${isWin ? 'text-emerald-700 font-medium' : 'text-zinc-300'}`}>
                              {holePayout(r) ?? '—'}
                            </td>
                            <td className="px-4 py-2.5 text-xs text-zinc-400">{note}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          })}

          {/* Treasury summary */}
          {payoutMap.size > 0 && (
            <div className="mt-2">
              <h2 className="text-sm font-semibold text-zinc-700 uppercase tracking-wide mb-3">
                Payouts
              </h2>
              <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50">
                      <th className="px-4 py-2.5 text-left font-medium text-zinc-600">Player</th>
                      <th className="px-4 py-2.5 text-right font-medium text-zinc-600">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...payoutMap.entries()]
                      .sort(([, a], [, b]) => b - a)
                      .map(([uid, total]) => (
                        <tr key={uid} className="border-b border-zinc-100 last:border-0">
                          <td className="px-4 py-2.5 text-zinc-900">
                            {userNameMap.get(uid) ?? 'Unknown'}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums font-medium text-emerald-700">
                            {fmt(total)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
