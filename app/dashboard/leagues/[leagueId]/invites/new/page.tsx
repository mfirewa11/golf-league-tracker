'use client'

import { use } from 'react'
import { useActionState } from 'react'
import Link from 'next/link'
import { createInviteAction } from '../../../actions'

const inputClass =
  'block w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200'

interface Props {
  params: Promise<{ leagueId: string }>
}

export default function NewInvitePage({ params }: Props) {
  const { leagueId } = use(params)
  const [state, formAction, pending] = useActionState(createInviteAction, undefined)

  return (
    <div className="max-w-md">
      <div className="mb-6">
        <Link
          href={`/dashboard/leagues/${leagueId}/invites`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← Invites
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Generate invite</h1>
        <p className="text-sm text-zinc-500 mt-0.5">
          Creates a link anyone can use to join this league. Optionally send it by email.
        </p>
      </div>

      <form action={formAction} className="space-y-5 bg-white rounded-lg border border-zinc-200 p-6">
        <input type="hidden" name="league_id" value={leagueId} />

        {state?.error && (
          <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
            {state.error}
          </p>
        )}

        <div>
          <label htmlFor="role" className="block text-sm font-medium text-zinc-700 mb-1">
            Role
          </label>
          <select id="role" name="role" defaultValue="player" className={inputClass}>
            <option value="player">Player</option>
            <option value="sub_only">Sub only</option>
            <option value="admin">Admin</option>
          </select>
          {state?.fieldErrors?.role && (
            <p className="mt-1 text-xs text-red-600">{state.fieldErrors.role?.[0]}</p>
          )}
        </div>

        <div>
          <label htmlFor="invited_email" className="block text-sm font-medium text-zinc-700 mb-1">
            Email <span className="font-normal text-zinc-400">(optional)</span>
          </label>
          <input
            id="invited_email"
            name="invited_email"
            type="email"
            placeholder="player@example.com"
            className={inputClass}
          />
          <p className="mt-1 text-xs text-zinc-400">
            If provided, an email containing the invite link will be sent to this address.
          </p>
          {state?.fieldErrors?.invited_email && (
            <p className="mt-1 text-xs text-red-600">{state.fieldErrors.invited_email?.[0]}</p>
          )}
        </div>

        <div className="flex gap-3 pt-1">
          <button
            type="submit"
            disabled={pending}
            className="rounded-lg bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700 disabled:opacity-50 transition-colors"
          >
            {pending ? 'Generating…' : 'Generate invite'}
          </button>
          <Link
            href={`/dashboard/leagues/${leagueId}/invites`}
            className="rounded-lg border border-zinc-200 px-4 py-2 text-sm font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  )
}
