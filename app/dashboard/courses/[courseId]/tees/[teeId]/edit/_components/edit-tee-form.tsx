'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { updateTeeAction } from '@/app/dashboard/courses/actions'

interface DefaultValues {
  name: string
  course_rating: number
  slope_rating: number
  front9_course_rating: number | null
  front9_slope_rating: number | null
  back9_course_rating: number | null
  back9_slope_rating: number | null
}

interface Props {
  courseId: string
  teeId: string
  defaultValues: DefaultValues
}

export default function EditTeeForm({ courseId, teeId, defaultValues }: Props) {
  const [state, formAction, isPending] = useActionState(updateTeeAction, undefined)

  return (
    <form action={formAction} className="space-y-4">
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <input type="hidden" name="course_id" value={courseId} />
      <input type="hidden" name="tee_id" value={teeId} />

      <div>
        <label
          className="block text-sm font-medium text-zinc-700 mb-1"
          htmlFor="tee-name"
        >
          Tee name
        </label>
        <input
          id="tee-name"
          name="name"
          type="text"
          required
          defaultValue={defaultValues.name}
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
            defaultValue={defaultValues.course_rating}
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
            defaultValue={defaultValues.slope_rating}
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
            defaultValue={defaultValues.front9_course_rating ?? ''}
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
            defaultValue={defaultValues.front9_slope_rating ?? ''}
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
            defaultValue={defaultValues.back9_course_rating ?? ''}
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
            defaultValue={defaultValues.back9_slope_rating ?? ''}
            className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
          />
        </div>
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? 'Saving…' : 'Save changes'}
      </Button>
    </form>
  )
}
