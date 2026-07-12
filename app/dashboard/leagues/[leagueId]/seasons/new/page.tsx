'use client'

import { use, useActionState } from 'react'
import Link from 'next/link'
import { createSeasonAction } from '@/app/dashboard/leagues/actions'
import { Button } from '@/components/ui/button'

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200'
const labelClass = 'block text-sm font-medium text-zinc-700 mb-1'
const errorClass = 'mt-1 text-xs text-red-500'

interface Props {
  params: Promise<{ leagueId: string }>
}

export default function NewSeasonPage({ params }: Props) {
  const { leagueId } = use(params)
  const [state, action, pending] = useActionState(createSeasonAction, undefined)

  return (
    <div className="max-w-lg">
      <div className="mb-6">
        <Link
          href={`/dashboard/leagues/${leagueId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← Back to league
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-2">Create a season</h1>
      </div>

      <form action={action} className="space-y-5">
        <input type="hidden" name="league_id" value={leagueId} />

        {state?.error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {state.error}
          </div>
        )}

        <div>
          <label htmlFor="name" className={labelClass}>Season name</label>
          <input
            id="name"
            name="name"
            type="text"
            required
            placeholder="e.g. Summer 2026"
            className={inputClass}
          />
          {state?.fieldErrors?.name && (
            <p className={errorClass}>{state.fieldErrors.name[0]}</p>
          )}
        </div>

        <div>
          <label htmlFor="start_date" className={labelClass}>Start date</label>
          <input
            id="start_date"
            name="start_date"
            type="date"
            required
            className={inputClass}
          />
          {state?.fieldErrors?.start_date && (
            <p className={errorClass}>{state.fieldErrors.start_date[0]}</p>
          )}
        </div>

        <div>
          <label htmlFor="end_date" className={labelClass}>
            End date <span className="text-zinc-400 font-normal">(optional)</span>
          </label>
          <input
            id="end_date"
            name="end_date"
            type="date"
            className={inputClass}
          />
        </div>

        <Button type="submit" disabled={pending} className="w-full">
          {pending ? 'Creating…' : 'Create season'}
        </Button>
      </form>
    </div>
  )
}
