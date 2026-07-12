import Link from 'next/link'
import { getUser } from '@/lib/dal'
import { createServiceClient } from '@/lib/supabase/server'
import AcceptForm from './_components/accept-form'

interface Props {
  params: Promise<{ token: string }>
}

export default async function InviteAcceptPage({ params }: Props) {
  const { token } = await params
  const user = await getUser()

  const service = createServiceClient()
  const { data: invite } = await service
    .from('league_invites')
    .select('id, league_id, role, status, expires_at, accepted_at, leagues(name)')
    .eq('token', token)
    .single()

  const leagueName =
    (invite?.leagues as unknown as { name: string } | null)?.name ?? 'this league'

  const isExpired = invite ? new Date(invite.expires_at) < new Date() : false
  const isInvalid = !invite || invite.status !== 'pending' || !!invite.accepted_at || isExpired

  if (isInvalid) {
    return (
      <div className="min-h-screen bg-zinc-50 flex items-center justify-center px-4">
        <div className="max-w-sm w-full bg-white rounded-xl border border-zinc-200 p-8 text-center">
          <div className="w-12 h-12 rounded-full bg-zinc-100 flex items-center justify-center mx-auto mb-4">
            <span className="text-2xl">⛳</span>
          </div>
          <h1 className="text-lg font-semibold text-zinc-900 mb-2">Invite unavailable</h1>
          <p className="text-sm text-zinc-500">
            {invite?.status === 'accepted'
              ? 'This invite has already been accepted.'
              : invite?.status === 'revoked'
                ? 'This invite has been revoked.'
                : 'This invite link is invalid or has expired.'}
          </p>
          <Link
            href="/dashboard"
            className="mt-6 inline-block text-sm font-medium text-zinc-900 underline underline-offset-4 hover:no-underline"
          >
            Go to dashboard
          </Link>
        </div>
      </div>
    )
  }

  const roleLabel = (invite.role as string).replace(/_/g, ' ')

  return (
    <div className="min-h-screen bg-zinc-50 flex items-center justify-center px-4">
      <div className="max-w-sm w-full bg-white rounded-xl border border-zinc-200 p-8 text-center">
        <div className="w-12 h-12 rounded-full bg-zinc-100 flex items-center justify-center mx-auto mb-4">
          <span className="text-2xl">⛳</span>
        </div>
        <p className="text-xs font-semibold uppercase tracking-widest text-zinc-400 mb-2">
          YourLeagueApp
        </p>
        <h1 className="text-xl font-semibold text-zinc-900 mb-1">
          You&apos;re invited to join
        </h1>
        <p className="text-lg font-medium text-zinc-700 mb-1">{leagueName}</p>
        <p className="text-sm text-zinc-500 mb-8">
          as a <span className="font-medium capitalize">{roleLabel}</span>
        </p>

        {user ? (
          <AcceptForm token={token} />
        ) : (
          <div className="space-y-3">
            <Link
              href={`/signup?redirect=${encodeURIComponent(`/invite/${token}`)}`}
              className="block w-full rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-zinc-700 transition-colors"
            >
              Create account &amp; join
            </Link>
            <Link
              href={`/login?redirect=${encodeURIComponent(`/invite/${token}`)}`}
              className="block w-full rounded-lg border border-zinc-200 px-4 py-2.5 text-sm font-medium text-zinc-700 hover:bg-zinc-50 transition-colors"
            >
              Sign in &amp; join
            </Link>
          </div>
        )}

        <p className="mt-6 text-xs text-zinc-400">
          Invite expires {new Date(invite.expires_at).toLocaleDateString()}
        </p>
      </div>
    </div>
  )
}
