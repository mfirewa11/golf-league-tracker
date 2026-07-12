import Link from 'next/link'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { revokeInviteAction } from '../../actions'
import CopyButton from './_components/copy-button'

interface Props {
  params: Promise<{ leagueId: string }>
}

async function getSiteOrigin(): Promise<string> {
  const h = await headers()
  const host = h.get('host') ?? 'localhost:3000'
  const proto = host.startsWith('localhost') ? 'http' : 'https'
  return `${proto}://${host}`
}

export default async function InvitesPage({ params }: Props) {
  const { leagueId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'admin') redirect(`/dashboard/leagues/${leagueId}`)

  const { data: league } = await supabase
    .from('leagues')
    .select('name')
    .eq('id', leagueId)
    .single()

  const service = createServiceClient()
  const { data: invites } = await service
    .from('league_invites')
    .select('id, role, invited_email, token, status, expires_at, accepted_at, invited_by, accepted_by')
    .eq('league_id', leagueId)
    .order('created_at', { ascending: false })

  const origin = await getSiteOrigin()

  const statusBadge = (status: string, expiresAt: string) => {
    const expired = new Date(expiresAt) < new Date()
    if (status === 'accepted') return <span className="text-xs font-medium text-green-600 bg-green-50 border border-green-200 rounded px-2 py-0.5">Accepted</span>
    if (status === 'revoked') return <span className="text-xs font-medium text-zinc-400 bg-zinc-50 border border-zinc-200 rounded px-2 py-0.5">Revoked</span>
    if (expired) return <span className="text-xs font-medium text-amber-600 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">Expired</span>
    return <span className="text-xs font-medium text-blue-600 bg-blue-50 border border-blue-200 rounded px-2 py-0.5">Pending</span>
  }

  return (
    <div>
      <div className="mb-6">
        <Link
          href={`/dashboard/leagues/${leagueId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {league?.name ?? 'League'}
        </Link>
        <div className="flex items-center justify-between mt-1">
          <h1 className="text-xl font-semibold text-zinc-900">Invites</h1>
          <Link
            href={`/dashboard/leagues/${leagueId}/invites/new`}
            className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
          >
            Generate invite
          </Link>
        </div>
      </div>

      {!invites?.length ? (
        <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No invites yet.</p>
          <Link
            href={`/dashboard/leagues/${leagueId}/invites/new`}
            className="text-sm text-zinc-600 underline underline-offset-2 mt-1 inline-block"
          >
            Generate the first invite
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {invites.map((invite) => {
            const isPending = invite.status === 'pending' && new Date(invite.expires_at) >= new Date()
            const inviteUrl = `${origin}/invite/${invite.token}`

            return (
              <div
                key={invite.id}
                className="bg-white rounded-lg border border-zinc-200 p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      {statusBadge(invite.status, invite.expires_at)}
                      <span className="text-sm font-medium text-zinc-700 capitalize">
                        {(invite.role as string).replace(/_/g, ' ')}
                      </span>
                      {invite.invited_email && (
                        <span className="text-sm text-zinc-500">→ {invite.invited_email}</span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400">
                      Expires {new Date(invite.expires_at).toLocaleDateString()}
                    </p>
                  </div>

                  {isPending && (
                    <form action={revokeInviteAction}>
                      <input type="hidden" name="invite_id" value={invite.id} />
                      <input type="hidden" name="league_id" value={leagueId} />
                      <button
                        type="submit"
                        className="text-xs text-red-500 hover:text-red-700 transition-colors shrink-0"
                      >
                        Revoke
                      </button>
                    </form>
                  )}
                </div>

                {isPending && (
                  <div className="flex items-center gap-2">
                    <p className="flex-1 rounded border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs text-zinc-600 font-mono truncate">
                      {inviteUrl}
                    </p>
                    <CopyButton text={inviteUrl} />
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

