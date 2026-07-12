'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { createCourseAction } from '@/app/dashboard/courses/actions'

export default function NewCoursePage() {
  const [state, formAction, isPending] = useActionState(createCourseAction, undefined)

  return (
    <div className="max-w-sm">
      <div className="mb-6">
        <Link
          href="/dashboard/courses"
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← Courses
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">New Course</h1>
      </div>

      <form action={formAction} className="space-y-4">
        {state?.error && <p className="text-sm text-red-600">{state.error}</p>}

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
            autoFocus
            className="w-full rounded-lg border border-zinc-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900"
          />
          {state?.fieldErrors?.name && (
            <p className="text-xs text-red-600 mt-1">{state.fieldErrors.name[0]}</p>
          )}
        </div>

        <Button type="submit" disabled={isPending}>
          {isPending ? 'Creating…' : 'Create course'}
        </Button>
      </form>
    </div>
  )
}
