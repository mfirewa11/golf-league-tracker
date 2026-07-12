'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { signupAction } from '../../actions'
import { Button } from '@/components/ui/button'

const inputClass =
  'block w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200'

export default function SignupForm({ redirectTo }: { redirectTo?: string }) {
  const [state, formAction, pending] = useActionState(signupAction, undefined)

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-zinc-400 mb-2">
          YourLeagueApp
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Create account</h1>
        <p className="mt-1.5 text-sm text-zinc-500">
          Already have an account?{' '}
          <Link
            href={redirectTo ? `/login?redirect=${encodeURIComponent(redirectTo)}` : '/login'}
            className="font-medium text-zinc-900 underline underline-offset-4 hover:no-underline"
          >
            Sign in
          </Link>
        </p>
      </div>

      {state?.success ? (
        <div className="rounded-lg border border-green-200 bg-green-50 px-4 py-4 text-center">
          <p className="text-sm font-medium text-green-800">Check your email</p>
          <p className="mt-1 text-sm text-green-700">{state.success}</p>
        </div>
      ) : (
        <form action={formAction} className="space-y-4">
          {redirectTo && <input type="hidden" name="redirect" value={redirectTo} />}
          {state?.error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
              {state.error}
            </p>
          )}
          <div>
            <label htmlFor="display_name" className="block text-sm font-medium text-zinc-700 mb-1">
              Display name
            </label>
            <input
              id="display_name"
              name="display_name"
              type="text"
              autoComplete="name"
              required
              placeholder="Jane Smith"
              className={inputClass}
            />
            {state?.fieldErrors?.display_name && (
              <p className="mt-1 text-xs text-red-600">{state.fieldErrors.display_name?.[0]}</p>
            )}
          </div>
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-zinc-700 mb-1">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@example.com"
              className={inputClass}
            />
            {state?.fieldErrors?.email && (
              <p className="mt-1 text-xs text-red-600">{state.fieldErrors.email?.[0]}</p>
            )}
          </div>
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-zinc-700 mb-1">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              required
              placeholder="At least 8 characters"
              className={inputClass}
            />
            {state?.fieldErrors?.password && (
              <p className="mt-1 text-xs text-red-600">{state.fieldErrors.password?.[0]}</p>
            )}
          </div>
          <Button type="submit" size="lg" disabled={pending} className="w-full">
            {pending ? 'Creating account…' : 'Create account'}
          </Button>
        </form>
      )}
    </div>
  )
}
