'use client'

import { useTransition } from 'react'
import { togglePairingLockAction } from '../actions'

interface Props {
  pairingId: string
  eventId: string
  seasonId: string
  leagueId: string
  locked: boolean
}

export default function LockButton({ pairingId, eventId, seasonId, leagueId, locked }: Props) {
  const [pending, startTransition] = useTransition()

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => {
      togglePairingLockAction(fd)
    })
  }

  return (
    <form onSubmit={handleSubmit}>
      <input type="hidden" name="pairing_id" value={pairingId} />
      <input type="hidden" name="locked" value={String(!locked)} />
      <input type="hidden" name="event_id" value={eventId} />
      <input type="hidden" name="season_id" value={seasonId} />
      <input type="hidden" name="league_id" value={leagueId} />
      <button
        type="submit"
        disabled={pending}
        title={locked ? 'Unlock pairing' : 'Lock pairing'}
        className="text-base leading-none disabled:opacity-40 transition-opacity"
        aria-label={locked ? 'Unlock pairing' : 'Lock pairing'}
      >
        {locked ? '🔒' : '🔓'}
      </button>
    </form>
  )
}
