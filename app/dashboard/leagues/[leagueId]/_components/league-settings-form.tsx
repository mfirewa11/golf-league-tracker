'use client'

import { useActionState } from 'react'
import { updateLeagueAction } from '@/app/dashboard/leagues/actions'
import { Button } from '@/components/ui/button'

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200'
const labelClass = 'block text-sm font-medium text-zinc-700 mb-1'
const errorClass = 'mt-1 text-xs text-red-500'

interface League {
  id: string
  name: string
  roster_contact_visibility: string
  score_entry_permission: string
}

export default function LeagueSettingsForm({ league }: { league: League }) {
  const [state, action, pending] = useActionState(updateLeagueAction, undefined)

  return (
    <div className="max-w-lg">
      <h2 className="text-sm font-medium text-zinc-700 mb-4">League settings</h2>
      <form action={action} className="space-y-5">
        <input type="hidden" name="league_id" value={league.id} />

        {state?.error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {state.error}
          </div>
        )}

        <div>
          <label htmlFor="settings-name" className={labelClass}>League name</label>
          <input
            id="settings-name"
            name="name"
            type="text"
            required
            defaultValue={league.name}
            className={inputClass}
          />
          {state?.fieldErrors?.name && (
            <p className={errorClass}>{state.fieldErrors.name[0]}</p>
          )}
        </div>

        <div>
          <label htmlFor="settings-roster" className={labelClass}>
            Who can see member contact info?
          </label>
          <select
            id="settings-roster"
            name="roster_contact_visibility"
            defaultValue={league.roster_contact_visibility}
            className={inputClass}
          >
            <option value="admins_only">Admins only</option>
            <option value="all_members">All members</option>
          </select>
        </div>

        <div>
          <label htmlFor="settings-score" className={labelClass}>
            Who can enter scores?
          </label>
          <select
            id="settings-score"
            name="score_entry_permission"
            defaultValue={league.score_entry_permission}
            className={inputClass}
          >
            <option value="group_members_and_admins">Group members and admins</option>
            <option value="admins_only">Admins only</option>
          </select>
        </div>

        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save settings'}
        </Button>
      </form>
    </div>
  )
}
