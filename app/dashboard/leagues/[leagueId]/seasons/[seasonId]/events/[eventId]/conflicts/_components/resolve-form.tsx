'use client'

import { useActionState } from 'react'
import { resolveConflictAction, type ResolveActionState } from '../actions'

interface Props {
  conflictId: string
  sourceAId: string
  sourceBId: string
  sourceAStrokes: number | null
  sourceBStrokes: number | null
  leagueId: string
  seasonId: string
  eventId: string
}

export default function ResolveForm({
  conflictId,
  sourceAId,
  sourceBId,
  sourceAStrokes,
  sourceBStrokes,
  leagueId,
  seasonId,
  eventId,
}: Props) {
  const [state, formAction, pending] = useActionState<ResolveActionState, FormData>(
    resolveConflictAction,
    undefined,
  )

  return (
    <div className="space-y-2">
      {state?.error && (
        <p className="text-sm text-red-600">{state.error}</p>
      )}
      <form action={formAction} className="flex gap-2">
        <input type="hidden" name="conflict_id" value={conflictId} />
        <input type="hidden" name="league_id" value={leagueId} />
        <input type="hidden" name="season_id" value={seasonId} />
        <input type="hidden" name="event_id" value={eventId} />
        <button
          type="submit"
          name="winning_hole_score_id"
          value={sourceAId}
          disabled={pending}
          className="flex-1 px-3 py-1.5 text-sm rounded border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 transition-colors"
        >
          {pending ? 'Saving…' : `Use Source A (${sourceAStrokes ?? '?'})`}
        </button>
        <button
          type="submit"
          name="winning_hole_score_id"
          value={sourceBId}
          disabled={pending}
          className="flex-1 px-3 py-1.5 text-sm rounded border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 transition-colors"
        >
          {pending ? 'Saving…' : `Use Source B (${sourceBStrokes ?? '?'})`}
        </button>
      </form>
    </div>
  )
}
