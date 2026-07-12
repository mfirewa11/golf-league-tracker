'use client'

import { useActionState } from 'react'
import { addLedgerEntryAction, type LedgerActionState } from '../actions'
import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'

interface Member {
  userId: string
  displayName: string
}

interface Props {
  leagueId: string
  members: Member[]
}

export default function AddEntryForm({ leagueId, members }: Props) {
  const [state, formAction, pending] = useActionState<LedgerActionState, FormData>(
    addLedgerEntryAction,
    undefined,
  )

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="league_id" value={leagueId} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
        <div>
          <label className="block text-xs font-medium text-zinc-600 mb-1">Member</label>
          <select
            name="user_id"
            required
            className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
          >
            <option value="">Select…</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>
                {m.displayName}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-zinc-600 mb-1">Type</label>
          <select
            name="type"
            className="w-full rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
          >
            <option value="dues_in">Dues in</option>
            <option value="adjustment">Adjustment</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-zinc-600 mb-1">Amount</label>
          <input
            type="number"
            name="amount"
            step="0.01"
            placeholder="0.00"
            required
            className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-zinc-600 mb-1">Note (optional)</label>
          <input
            type="text"
            name="note"
            maxLength={200}
            placeholder="Season dues, correction…"
            className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
          />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
        >
          {pending ? 'Adding…' : 'Add entry'}
        </button>
        {state && 'error' in state && (
          <p className="text-sm text-red-600">{state.error}</p>
        )}
        {state && 'success' in state && (
          <p className="text-sm text-emerald-600">Entry added.</p>
        )}
      </div>
    </form>
  )
}
