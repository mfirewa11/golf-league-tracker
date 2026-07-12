'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { updateCourseAction } from '@/app/dashboard/courses/actions'

interface Props {
  courseId: string
  defaultName: string
}

export default function EditCourseForm({ courseId, defaultName }: Props) {
  const [state, formAction, isPending] = useActionState(updateCourseAction, undefined)

  return (
    <form action={formAction} className="space-y-4">
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

      <input type="hidden" name="course_id" value={courseId} />

      <div>
        <label
          className="block text-sm font-medium text-zinc-700 mb-1"
          htmlFor="name"
        >
          Course name
        </label>
        <input
          id="name"
          name="name"
          type="text"
          required
          defaultValue={defaultName}
          className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
        />
        {state?.fieldErrors?.name && (
          <p className="text-xs text-red-600 mt-1">{state.fieldErrors.name[0]}</p>
        )}
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? 'Saving…' : 'Save changes'}
      </Button>
    </form>
  )
}
