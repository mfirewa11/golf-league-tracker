'use client'

import { useActionState } from 'react'
import { acceptInviteAction } from '@/app/dashboard/leagues/actions'

export default function AcceptForm({ token }: { token: string }) {
  const [state, formAction, pending] = useActionState(acceptInviteAction, undefined)

  return (
    <form action={formAction}>
      <input type="hidden" name="token" value={token} />
      {state?.error && (
        <p className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
          {state.error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 transition-colors"
      >
        {pending ? 'Joining…' : 'Accept invite'}
      </button>
    </form>
  )
}
