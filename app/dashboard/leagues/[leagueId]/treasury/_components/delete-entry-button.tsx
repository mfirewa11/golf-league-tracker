'use client'

import { useTransition } from 'react'
import { deleteLedgerEntryAction } from '../actions'

interface Props {
  entryId: string
  leagueId: string
}

export default function DeleteEntryButton({ entryId, leagueId }: Props) {
  const [pending, startTransition] = useTransition()

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => {
      deleteLedgerEntryAction(fd)
    })
  }

  return (
    <form onSubmit={handleSubmit}>
      <input type="hidden" name="entry_id" value={entryId} />
      <input type="hidden" name="league_id" value={leagueId} />
      <button
        type="submit"
        disabled={pending}
        className="text-xs text-zinc-400 hover:text-red-600 transition-colors disabled:opacity-50"
        title="Delete entry"
      >
        {pending ? '…' : '×'}
      </button>
    </form>
  )
}
