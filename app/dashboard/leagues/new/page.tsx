'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { createLeagueAction } from '@/app/dashboard/leagues/actions'
import { Button } from '@/components/ui/button'

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200'
const labelClass = 'block text-sm font-medium text-zinc-700 mb-1'
const errorClass = 'mt-1 text-xs text-red-500'

export default function NewLeaguePage() {
  const [state, action, pending] = useActionState(createLeagueAction, undefined)

  return (
    <div className="max-w-lg">
      <div className="mb-6">
        <Link href="/dashboard" className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
          ← Back to leagues
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-2">Create a league</h1>
      </div>

      <form action={action} className="space-y-5">
        {state?.error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {state.error}
          </div>
        )}

        <div>
          <label htmlFor="name" className={labelClass}>
            League name
          </label>
          <input
            id="name"
            name="name"
            type="text"
            required
            placeholder="e.g. BNHL Summer League"
            className={inputClass}
          />
          {state?.fieldErrors?.name && (
            <p className={errorClass}>{state.fieldErrors.name[0]}</p>
          )}
        </div>

        <div>
          <label htmlFor="roster_contact_visibility" className={labelClass}>
            Who can see member contact info?
          </label>
          <select
            id="roster_contact_visibility"
            name="roster_contact_visibility"
            defaultValue="admins_only"
            className={inputClass}
          >
            <option value="admins_only">Admins only</option>
            <option value="all_members">All members</option>
          </select>
        </div>

        <div>
          <label htmlFor="score_entry_permission" className={labelClass}>
            Who can enter scores?
          </label>
          <select
            id="score_entry_permission"
            name="score_entry_permission"
            defaultValue="group_members_and_admins"
            className={inputClass}
          >
            <option value="group_members_and_admins">Group members and admins</option>
            <option value="admins_only">Admins only</option>
          </select>
        </div>

        <Button type="submit" disabled={pending} className="w-full">
          {pending ? 'Creating…' : 'Create league'}
        </Button>
      </form>
    </div>
  )
}
