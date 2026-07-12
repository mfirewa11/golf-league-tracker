'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { createTeamAction, type ActionState } from '../actions'

interface Props {
  seasonId: string
  leagueId: string
  nextTeamNumber: number
}

export default function CreateTeamForm({ seasonId, leagueId, nextTeamNumber }: Props) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(createTeamAction, undefined)

  return (
    <form action={formAction} className="border border-dashed border-zinc-200 rounded-lg p-4">
      <h3 className="text-sm font-medium text-zinc-700 mb-3">Add a team</h3>
      <input type="hidden" name="season_id" value={seasonId} />
      <input type="hidden" name="league_id" value={leagueId} />

      <div className="flex gap-3 items-end flex-wrap">
        <div>
          <label htmlFor="team_number" className="block text-xs text-zinc-500 mb-1">
            Team #
          </label>
          <input
            id="team_number"
            name="team_number"
            type="number"
            min={1}
            defaultValue={nextTeamNumber}
            className="w-20 rounded-md border border-zinc-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-400"
            aria-invalid={!!state?.fieldErrors?.team_number}
          />
          {state?.fieldErrors?.team_number && (
            <p className="text-xs text-red-600 mt-1">{state.fieldErrors.team_number[0]}</p>
          )}
        </div>

        <div className="flex-1 min-w-[140px]">
          <label htmlFor="team_name" className="block text-xs text-zinc-500 mb-1">
            Name <span className="text-zinc-400">(optional)</span>
          </label>
          <input
            id="team_name"
            name="name"
            type="text"
            placeholder="e.g. Eagles"
            className="w-full rounded-md border border-zinc-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-400"
          />
        </div>

        <Button type="submit" size="sm" disabled={pending}>
          {pending ? 'Creating…' : 'Create team'}
        </Button>
      </div>

      {state?.error && (
        <p className="text-xs text-red-600 mt-2">{state.error}</p>
      )}
    </form>
  )
}
