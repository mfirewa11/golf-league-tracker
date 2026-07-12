import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import AddEntryForm from './_components/add-entry-form'
import DeleteEntryButton from './_components/delete-entry-button'

interface Props {
  params: Promise<{ leagueId: string }>
}

const TYPE_LABELS: Record<string, string> = {
  dues_in: 'Dues in',
  skins_payout: 'Skins payout',
  adjustment: 'Adjustment',
}

function fmt(amount: number): string {
  const sign = amount < 0 ? '−' : ''
  return `${sign}$${Math.abs(amount).toFixed(2)}`
}

function fmtSigned(amount: number): string {
  if (amount === 0) return '$0.00'
  const sign = amount > 0 ? '+' : '−'
  return `${sign}$${Math.abs(amount).toFixed(2)}`
}

export default async function TreasuryPage({ params }: Props) {
  const { leagueId } = await params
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

  const { data: league } = await service
    .from('leagues')
    .select('name')
    .eq('id', leagueId)
    .single()

  if (!league) redirect('/dashboard')

  // Load all ledger entries for this league
  const { data: entriesRaw } = await service
    .from('ledger_entries')
    .select('id, user_id, event_id, type, amount, note, created_at')
    .eq('league_id', leagueId)
    .order('created_at', { ascending: false })

  const entries = entriesRaw ?? []

  // Load all league members for names and for the add form
  const { data: membersRaw } = await service
    .from('league_memberships')
    .select('user_id, users(id, display_name)')
    .eq('league_id', leagueId)
    .order('joined_at', { ascending: true })

  const members = (membersRaw ?? []).map((m) => {
    const u = m.user_id
    const uData = m.users as unknown as { id: string; display_name: string } | null
    return { userId: u as string, displayName: uData?.display_name ?? 'Unknown' }
  })

  const userNameMap = new Map(members.map((m) => [m.userId, m.displayName]))

  // Load event numbers for entries that reference an event
  const DUMMY = '00000000-0000-0000-0000-000000000000'
  const eventIds = [...new Set(entries.flatMap((e) => (e.event_id ? [e.event_id as string] : [])))]
  const { data: eventsRaw } = await service
    .from('events')
    .select('id, event_number, date')
    .in('id', eventIds.length > 0 ? eventIds : [DUMMY])

  const eventMap = new Map(
    (eventsRaw ?? []).map((e) => [e.id as string, { number: e.event_number as number, date: e.date as string }]),
  )

  // Compute per-member totals
  type MemberTotals = { duesIn: number; skinsWon: number; adjustments: number }
  const totalsMap = new Map<string, MemberTotals>()

  for (const entry of entries) {
    const uid = entry.user_id as string
    if (!totalsMap.has(uid)) totalsMap.set(uid, { duesIn: 0, skinsWon: 0, adjustments: 0 })
    const t = totalsMap.get(uid)!
    const amt = entry.amount as number
    if (entry.type === 'dues_in') t.duesIn += amt
    else if (entry.type === 'skins_payout') t.skinsWon += amt
    else if (entry.type === 'adjustment') t.adjustments += amt
  }

  // Include all league members in the summary (even those with no entries)
  for (const m of members) {
    if (!totalsMap.has(m.userId)) totalsMap.set(m.userId, { duesIn: 0, skinsWon: 0, adjustments: 0 })
  }

  // net from the member's perspective: skinsWon + adjustments - duesIn
  // positive = member has received more than paid (league owes them)
  // negative = member has paid more than received (member is net contributor)
  const summaryRows = [...totalsMap.entries()]
    .map(([uid, t]) => ({
      userId: uid,
      name: userNameMap.get(uid) ?? 'Unknown',
      duesIn: t.duesIn,
      skinsWon: t.skinsWon,
      adjustments: t.adjustments,
      net: t.skinsWon + t.adjustments - t.duesIn,
    }))
    .sort((a, b) => a.name.localeCompare(b.name))

  // League-level totals
  const leagueDuesIn = summaryRows.reduce((s, r) => s + r.duesIn, 0)
  const leagueSkinsOut = summaryRows.reduce((s, r) => s + r.skinsWon, 0)
  const leagueAdj = summaryRows.reduce((s, r) => s + r.adjustments, 0)
  const leagueTreasuryBalance = leagueDuesIn - leagueSkinsOut + leagueAdj

  return (
    <div className="max-w-3xl">
      <div className="mb-6">
        <Link
          href={`/dashboard/leagues/${leagueId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {league.name}
        </Link>
        <div className="flex items-baseline justify-between mt-1">
          <h1 className="text-xl font-semibold text-zinc-900">Treasury</h1>
          <div className="text-sm text-zinc-500">
            Balance:{' '}
            <span className={leagueTreasuryBalance >= 0 ? 'font-semibold text-zinc-900' : 'font-semibold text-amber-600'}>
              {fmt(leagueTreasuryBalance)}
            </span>
          </div>
        </div>
        <p className="text-xs text-zinc-400 mt-0.5">
          Dues collected {fmt(leagueDuesIn)} · Skins paid out {fmt(leagueSkinsOut)}
          {leagueAdj !== 0 && ` · Adj ${fmtSigned(leagueAdj)}`}
        </p>
      </div>

      {/* Per-member balance summary */}
      <div className="mb-8">
        <h2 className="text-sm font-semibold text-zinc-700 uppercase tracking-wide mb-3">Balances</h2>
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50">
                <th className="px-4 py-2.5 text-left font-medium text-zinc-600">Member</th>
                <th className="px-4 py-2.5 text-right font-medium text-zinc-600 w-28">Dues In</th>
                <th className="px-4 py-2.5 text-right font-medium text-zinc-600 w-28">Skins Won</th>
                <th className="px-4 py-2.5 text-right font-medium text-zinc-600 w-24">Adj</th>
                <th className="px-4 py-2.5 text-right font-medium text-zinc-600 w-28">Net</th>
              </tr>
            </thead>
            <tbody>
              {summaryRows.map((r) => (
                <tr key={r.userId} className="border-b border-zinc-100 last:border-0">
                  <td className="px-4 py-2.5 text-zinc-900">
                    {r.name}
                    {r.userId === user.id && (
                      <span className="ml-2 text-xs text-zinc-400">(you)</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-zinc-600">
                    {r.duesIn > 0 ? fmt(r.duesIn) : <span className="text-zinc-300">—</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">
                    {r.skinsWon > 0 ? fmt(r.skinsWon) : <span className="text-zinc-300">—</span>}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-zinc-500">
                    {r.adjustments !== 0 ? fmtSigned(r.adjustments) : <span className="text-zinc-300">—</span>}
                  </td>
                  <td className={`px-4 py-2.5 text-right tabular-nums font-medium ${r.net > 0 ? 'text-emerald-700' : r.net < 0 ? 'text-amber-600' : 'text-zinc-400'}`}>
                    {r.duesIn === 0 && r.skinsWon === 0 && r.adjustments === 0
                      ? <span className="text-zinc-300 font-normal">—</span>
                      : fmtSigned(r.net)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-1.5 text-xs text-zinc-400">
          Net = skins won + adjustments − dues in. Positive (green) = net recipient; negative (amber) = net contributor.
        </p>
      </div>

      {/* Admin: add entry form */}
      {isAdmin && (
        <div className="mb-8">
          <h2 className="text-sm font-semibold text-zinc-700 uppercase tracking-wide mb-3">Add Entry</h2>
          <div className="rounded-lg border border-zinc-200 bg-white p-4">
            <AddEntryForm leagueId={leagueId} members={members} />
          </div>
        </div>
      )}

      {/* Entry log */}
      <div>
        <h2 className="text-sm font-semibold text-zinc-700 uppercase tracking-wide mb-3">
          Ledger ({entries.length} {entries.length === 1 ? 'entry' : 'entries'})
        </h2>
        {entries.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-200 py-10 text-center">
            <p className="text-sm text-zinc-400">No ledger entries yet.</p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-zinc-100 bg-zinc-50">
                  <th className="px-4 py-2.5 text-left font-medium text-zinc-600">Date</th>
                  <th className="px-4 py-2.5 text-left font-medium text-zinc-600">Member</th>
                  <th className="px-4 py-2.5 text-left font-medium text-zinc-600">Type</th>
                  <th className="px-4 py-2.5 text-right font-medium text-zinc-600 w-24">Amount</th>
                  <th className="px-4 py-2.5 text-left font-medium text-zinc-400 text-xs">Event / Note</th>
                  {isAdmin && <th className="px-2 py-2.5 w-8" />}
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const uid = entry.user_id as string
                  const eventRef = entry.event_id
                    ? eventMap.get(entry.event_id as string)
                    : null
                  const contextNote = [
                    eventRef ? `Event #${eventRef.number}` : null,
                    entry.note as string | null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                  const entryType = entry.type as string
                  const amount = entry.amount as number
                  const isSkinsRow = entryType === 'skins_payout'
                  return (
                    <tr key={entry.id as string} className="border-b border-zinc-100 last:border-0">
                      <td className="px-4 py-2.5 text-zinc-500 tabular-nums whitespace-nowrap">
                        {(entry.created_at as string).slice(0, 10)}
                      </td>
                      <td className="px-4 py-2.5 text-zinc-900">
                        {userNameMap.get(uid) ?? 'Unknown'}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`inline-flex text-xs px-1.5 py-0.5 rounded font-medium ${
                          isSkinsRow
                            ? 'bg-emerald-50 text-emerald-700'
                            : entryType === 'dues_in'
                              ? 'bg-blue-50 text-blue-700'
                              : 'bg-zinc-100 text-zinc-600'
                        }`}>
                          {TYPE_LABELS[entryType] ?? entryType}
                        </span>
                      </td>
                      <td className={`px-4 py-2.5 text-right tabular-nums font-medium ${
                        isSkinsRow ? 'text-emerald-700' : 'text-zinc-900'
                      }`}>
                        {fmt(amount)}
                      </td>
                      <td className="px-4 py-2.5 text-xs text-zinc-400">
                        {contextNote || <span className="text-zinc-200">—</span>}
                      </td>
                      {isAdmin && (
                        <td className="px-2 py-2.5 text-right">
                          {!isSkinsRow && (
                            <DeleteEntryButton
                              entryId={entry.id as string}
                              leagueId={leagueId}
                            />
                          )}
                        </td>
                      )}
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
