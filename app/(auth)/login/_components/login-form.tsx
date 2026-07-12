'use client'

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { loginAction, magicLinkAction } from '../../actions'
import { Button } from '@/components/ui/button'

type Tab = 'password' | 'magic'

const inputClass =
  'block w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder-zinc-400 focus:border-zinc-500 focus:outline-none focus:ring-2 focus:ring-zinc-200'

export default function LoginForm({ redirectTo }: { redirectTo?: string }) {
  const [tab, setTab] = useState<Tab>('password')
  const [passwordState, loginFormAction, loginPending] = useActionState(loginAction, undefined)
  const [magicState, magicFormAction, magicPending] = useActionState(magicLinkAction, undefined)

  const signupHref = redirectTo
    ? `/signup?redirect=${encodeURIComponent(redirectTo)}`
    : '/signup'

  return (
    <div className="w-full max-w-sm">
      <div className="mb-8 text-center">
        <p className="text-xs font-semibold uppercase tracking-widest text-zinc-400 mb-2">
          YourLeagueApp
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-900">Sign in</h1>
        <p className="mt-1.5 text-sm text-zinc-500">
          Don&apos;t have an account?{' '}
          <Link
            href={signupHref}
            className="font-medium text-zinc-900 underline underline-offset-4 hover:no-underline"
          >
            Sign up
          </Link>
        </p>
      </div>

      {/* Tab switcher */}
      <div className="flex rounded-lg border border-zinc-200 bg-zinc-100 p-1 mb-6">
        <button
          type="button"
          onClick={() => setTab('password')}
          className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
            tab === 'password'
              ? 'bg-white text-zinc-900 shadow-sm'
              : 'text-zinc-500 hover:text-zinc-700'
          }`}
        >
          Password
        </button>
        <button
          type="button"
          onClick={() => setTab('magic')}
          className={`flex-1 rounded-md py-1.5 text-sm font-medium transition-colors ${
            tab === 'magic'
              ? 'bg-white text-zinc-900 shadow-sm'
              : 'text-zinc-500 hover:text-zinc-700'
          }`}
        >
          Magic link
        </button>
      </div>

      {tab === 'password' && (
        <form action={loginFormAction} className="space-y-4">
          {redirectTo && <input type="hidden" name="redirect" value={redirectTo} />}
          {passwordState?.error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
              {passwordState.error}
            </p>
          )}
          <div>
            <label htmlFor="login-email" className="block text-sm font-medium text-zinc-700 mb-1">
              Email
            </label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@example.com"
              className={inputClass}
            />
            {passwordState?.fieldErrors?.email && (
              <p className="mt-1 text-xs text-red-600">{passwordState.fieldErrors.email?.[0]}</p>
            )}
          </div>
          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-zinc-700 mb-1">
              Password
            </label>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              placeholder="••••••••"
              className={inputClass}
            />
            {passwordState?.fieldErrors?.password && (
              <p className="mt-1 text-xs text-red-600">{passwordState.fieldErrors.password?.[0]}</p>
            )}
          </div>
          <Button type="submit" size="lg" disabled={loginPending} className="w-full">
            {loginPending ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
      )}

      {tab === 'magic' && (
        <form action={magicFormAction} className="space-y-4">
          {magicState?.error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-600">
              {magicState.error}
            </p>
          )}
          {magicState?.success && (
            <p className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
              {magicState.success}
            </p>
          )}
          <div>
            <label htmlFor="magic-email" className="block text-sm font-medium text-zinc-700 mb-1">
              Email
            </label>
            <input
              id="magic-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@example.com"
              className={inputClass}
            />
            {magicState?.fieldErrors?.email && (
              <p className="mt-1 text-xs text-red-600">{magicState.fieldErrors.email?.[0]}</p>
            )}
          </div>
          <Button type="submit" size="lg" disabled={magicPending} className="w-full">
            {magicPending ? 'Sending…' : 'Send sign-in link'}
          </Button>
        </form>
      )}
    </div>
  )
}
