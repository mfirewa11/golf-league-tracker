'use client'

import { useActionState } from 'react'
import { setHandicapOverrideAction, type OverrideResult } from '../actions'
import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'

export default function SetOverrideForm({
  leagueId,
  targetUserId,
  currentOverride,
}: {
  leagueId: string
  targetUserId: string
  currentOverride: number | null
}) {
  const [state, formAction] = useActionState<OverrideResult, FormData>(
    setHandicapOverrideAction,
    undefined,
  )

  return (
    <form action={formAction} className="flex items-end gap-3 flex-wrap">
      <input type="hidden" name="league_id" value={leagueId} />
      <input type="hidden" name="target_user_id" value={targetUserId} />
      <div>
        <label className="block text-xs text-zinc-500 mb-1" htmlFor="override-value">
          Override value
        </label>
        <input
          id="override-value"
          name="value"
          type="number"
          step="0.1"
          min="-10"
          max="54"
          defaultValue={currentOverride ?? ''}
          placeholder="e.g. 14.5"
          className="w-28 rounded-md border border-zinc-200 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
        />
      </div>
      <button type="submit" className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}>
        Set override
      </button>
      {state?.error && <p className="text-xs text-red-600 self-end">{state.error}</p>}
    </form>
  )
}
