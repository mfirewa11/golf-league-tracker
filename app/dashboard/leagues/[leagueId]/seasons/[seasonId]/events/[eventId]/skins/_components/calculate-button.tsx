'use client'

import { useActionState } from 'react'
import { calculateSkinsAction, type SkinsActionState } from '../actions'
import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'

interface Props {
  eventId: string
  leagueId: string
  seasonId: string
  hasResults: boolean
}

export default function CalculateButton({ eventId, leagueId, seasonId, hasResults }: Props) {
  const [state, formAction, pending] = useActionState<SkinsActionState, FormData>(
    calculateSkinsAction,
    undefined,
  )

  return (
    <form action={formAction}>
      <input type="hidden" name="event_id" value={eventId} />
      <input type="hidden" name="league_id" value={leagueId} />
      <input type="hidden" name="season_id" value={seasonId} />
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className={cn(buttonVariants({ variant: 'default', size: 'sm' }), 'min-w-36')}
        >
          {pending
            ? 'Calculating…'
            : hasResults
              ? 'Recalculate skins'
              : 'Calculate skins'}
        </button>
        {state?.error && (
          <p className="text-sm text-red-600">{state.error}</p>
        )}
      </div>
    </form>
  )
}
