import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createServiceClient } from '@/lib/supabase/server'
import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'
import SetOverrideForm from './_components/set-override-form'
import { clearHandicapOverrideAction } from './actions'

interface Props {
  params: Promise<{ leagueId: string; userId: string }>
}

export default async function HandicapOverridePage({ params }: Props) {
  const { leagueId, userId: targetUserId } = await params
  const user = await requireUser()
  const service = createServiceClient()

  // Must be a league admin
  const { data: actorMembership } = await service
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()
  if (!actorMembership || actorMembership.role !== 'admin') {
    redirect(`/dashboard/leagues/${leagueId}`)
  }

  // Target member data
  const { data: target } = await service
    .from('league_memberships')
    .select('league_handicap_index, handicap_status, manual_override_value, user:users(display_name)')
    .eq('league_id', leagueId)
    .eq('user_id', targetUserId)
    .single()
  if (!target) redirect(`/dashboard/leagues/${leagueId}`)

  const targetDisplayName =
    (target.user as unknown as { display_name: string } | null)?.display_name ?? 'Member'
  const isOverride = target.handicap_status === 'admin_assigned'

  // Handicap history (most recent 20)
  const { data: history } = await service
    .from('handicap_history')
    .select('event_id, gross_score, adjusted_gross_score, differential, counted_toward_handicap, resulting_handicap_index, events(event_number, date)')
    .eq('league_id', leagueId)
    .eq('user_id', targetUserId)
    .order('created_at', { ascending: false })
    .limit(20)

  return (
    <div className="max-w-2xl">
      <div className="mb-6">
        <Link
          href={`/dashboard/leagues/${leagueId}?tab=members`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← Members
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-2">
          Handicap — {targetDisplayName}
        </h1>
      </div>

      {/* Current index card */}
      <div className="mb-4 p-4 bg-white rounded-lg border border-zinc-200 flex items-center justify-between">
        <div>
          <p className="text-xs text-zinc-500 mb-0.5">Current handicap index</p>
          <p className="text-3xl font-semibold text-zinc-900">
            {target.league_handicap_index != null ? target.league_handicap_index : '—'}
          </p>
        </div>
        <StatusBadge status={target.handicap_status as string} />
      </div>

      {/* Admin override panel */}
      <div className="mb-6 p-4 bg-white rounded-lg border border-zinc-200 space-y-4">
        <h2 className="text-sm font-semibold text-zinc-700">Admin override</h2>
        <p className="text-xs text-zinc-400">
          Setting an override replaces the computed index immediately. The computed index continues
          accumulating in the background — clearing the override restores the latest computed value.
        </p>
        <SetOverrideForm
          leagueId={leagueId}
          targetUserId={targetUserId}
          currentOverride={target.manual_override_value as number | null}
        />
        {isOverride && (
          <form action={clearHandicapOverrideAction}>
            <input type="hidden" name="league_id" value={leagueId} />
            <input type="hidden" name="target_user_id" value={targetUserId} />
            <button
              type="submit"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              Clear override
            </button>
          </form>
        )}
      </div>

      {/* Handicap history table */}
      <div>
        <h2 className="text-sm font-semibold text-zinc-700 mb-3">Round history</h2>
        {!history?.length ? (
          <p className="text-sm text-zinc-400">No rounds recorded yet.</p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50">
                  <th className="px-3 py-2 text-left text-xs font-medium text-zinc-500">Event</th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-zinc-500">Gross</th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-zinc-500">AGS</th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-zinc-500">Diff</th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-zinc-500">Index after</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => {
                  const ev = h.events as unknown as { event_number: number; date: string } | null
                  return (
                    <tr
                      key={h.event_id}
                      className={cn(
                        'border-b border-zinc-100 last:border-0',
                        !h.counted_toward_handicap && 'opacity-40',
                      )}
                    >
                      <td className="px-3 py-2 text-zinc-700">
                        #{ev?.event_number ?? '?'}
                        <span className="ml-1 text-zinc-400">{ev?.date ?? ''}</span>
                        {!h.counted_toward_handicap && (
                          <span className="ml-2 text-xs text-zinc-400">not counted</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right text-zinc-600">{h.gross_score}</td>
                      <td className="px-3 py-2 text-right text-zinc-600">{h.adjusted_gross_score}</td>
                      <td className="px-3 py-2 text-right text-zinc-600">
                        {(h.differential as number).toFixed(2)}
                      </td>
                      <td className="px-3 py-2 text-right text-zinc-600">
                        {h.resulting_handicap_index}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  if (status === 'admin_assigned') {
    return (
      <span className="text-xs bg-amber-100 text-amber-700 px-2 py-1 rounded-full font-medium">
        admin assigned
      </span>
    )
  }
  if (status === 'official') {
    return (
      <span className="text-xs bg-green-100 text-green-700 px-2 py-1 rounded-full font-medium">
        official
      </span>
    )
  }
  return (
    <span className="text-xs bg-zinc-100 text-zinc-500 px-2 py-1 rounded-full font-medium">
      provisional
    </span>
  )
}
