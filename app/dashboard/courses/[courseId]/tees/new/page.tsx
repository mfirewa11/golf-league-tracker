'use client'

import { use } from 'react'
import { useActionState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { createTeeAction } from '@/app/dashboard/courses/actions'

export default function NewTeePage({
  params,
}: {
  params: Promise<{ courseId: string }>
}) {
  const { courseId } = use(params)
  const [state, formAction, isPending] = useActionState(createTeeAction, undefined)

  return (
    <div className="max-w-md">
      <div className="mb-6">
        <Link
          href={`/dashboard/courses/${courseId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← Course
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Add Tee</h1>
      </div>

      <form action={formAction} className="space-y-4">
        {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

        <input type="hidden" name="course_id" value={courseId} />

        <div>
          <label className="block text-sm font-medium text-zinc-700 mb-1">
            Number of holes
          </label>
          <select
            name="holes_count"
            defaultValue="18"
            className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
          >
            <option value="18">18 holes</option>
            <option value="9">9 holes</option>
          </select>
        </div>

        <div>
          <label
            className="block text-sm font-medium text-zinc-700 mb-1"
            htmlFor="name"
          >
            Tee name
          </label>
          <input
            id="name"
            name="name"
            type="text"
            required
            placeholder="e.g. White, Blue, Gold"
            className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
          />
          {state?.fieldErrors?.name && (
            <p className="text-xs text-red-600 mt-1">{state.fieldErrors.name[0]}</p>
          )}
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label
              className="block text-sm font-medium text-zinc-700 mb-1"
              htmlFor="course_rating"
            >
              Course rating
            </label>
            <input
              id="course_rating"
              name="course_rating"
              type="number"
              step="0.1"
              required
              placeholder="e.g. 71.4"
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
            {state?.fieldErrors?.course_rating && (
              <p className="text-xs text-red-600 mt-1">
                {state.fieldErrors.course_rating[0]}
              </p>
            )}
          </div>
          <div>
            <label
              className="block text-sm font-medium text-zinc-700 mb-1"
              htmlFor="slope_rating"
            >
              Slope rating
            </label>
            <input
              id="slope_rating"
              name="slope_rating"
              type="number"
              required
              placeholder="e.g. 128"
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
            {state?.fieldErrors?.slope_rating && (
              <p className="text-xs text-red-600 mt-1">
                {state.fieldErrors.slope_rating[0]}
              </p>
            )}
          </div>
        </div>

        <p className="text-xs text-zinc-400">
          Front/back 9 ratings are only required for 18-hole tees used in 9-hole events.
        </p>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-zinc-700 mb-1">
              Front 9 rating
            </label>
            <input
              name="front9_course_rating"
              type="number"
              step="0.1"
              placeholder="e.g. 35.8"
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-zinc-700 mb-1">
              Front 9 slope
            </label>
            <input
              name="front9_slope_rating"
              type="number"
              placeholder="e.g. 124"
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-zinc-700 mb-1">
              Back 9 rating
            </label>
            <input
              name="back9_course_rating"
              type="number"
              step="0.1"
              placeholder="e.g. 35.6"
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-zinc-700 mb-1">
              Back 9 slope
            </label>
            <input
              name="back9_slope_rating"
              type="number"
              placeholder="e.g. 132"
              className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
            />
          </div>
        </div>

        <Button type="submit" disabled={isPending}>
          {isPending ? 'Adding…' : 'Add tee'}
        </Button>
      </form>
    </div>
  )
}
