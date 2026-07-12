import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import LeagueSettingsForm from './_components/league-settings-form'

interface Props {
  params: Promise<{ leagueId: string }>
  searchParams: Promise<{ tab?: string }>
}

export default async function LeaguePage({ params, searchParams }: Props) {
  const { leagueId } = await params
  const { tab = 'seasons' } = await searchParams
  const user = await requireUser()
  const supabase = await createClient()

  // Verify membership and get role
  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()

  if (!membership) redirect('/dashboard')

  const isAdmin = membership.role === 'admin'

  // Fetch league details
  const { data: league } = await supabase
    .from('leagues')
    .select('id, name, roster_contact_visibility, score_entry_permission')
    .eq('id', leagueId)
    .single()

  if (!league) redirect('/dashboard')

  const tabs = [
    { key: 'seasons', label: 'Seasons' },
    { key: 'members', label: 'Members' },
    ...(isAdmin ? [{ key: 'settings', label: 'Settings' }] : []),
  ]

  return (
    <div>
      <div className="mb-6">
        <Link href="/dashboard" className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
          ← Leagues
        </Link>
        <div className="flex items-center justify-between mt-1">
          <h1 className="text-xl font-semibold text-zinc-900">{league.name}</h1>
          <div className="flex items-center gap-2">
            <Link
              href={`/league/${leagueId}/public`}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              Public page ↗
            </Link>
            <Link
              href={`/dashboard/leagues/${leagueId}/treasury`}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              Treasury
            </Link>
            {isAdmin && (
              <Link
                href={`/dashboard/leagues/${leagueId}/invites`}
                className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
              >
                Manage invites
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* Tab nav */}
      <div className="flex gap-1 mb-6 border-b border-zinc-200">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/dashboard/leagues/${leagueId}?tab=${t.key}`}
            className={cn(
              'px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors',
              tab === t.key
                ? 'border-zinc-900 text-zinc-900'
                : 'border-transparent text-zinc-500 hover:text-zinc-700'
            )}
          >
            {t.label}
          </Link>
        ))}
      </div>

      {/* Tab content */}
      {tab === 'seasons' && (
        <SeasonsTab leagueId={leagueId} isAdmin={isAdmin} />
      )}
      {tab === 'members' && (
        <MembersTab leagueId={leagueId} userId={user.id} isAdmin={isAdmin} showContact={isAdmin || league.roster_contact_visibility === 'all_members'} />
      )}
      {tab === 'settings' && isAdmin && (
        <LeagueSettingsForm league={league} />
      )}
      {tab === 'settings' && !isAdmin && redirect(`/dashboard/leagues/${leagueId}`)}
    </div>
  )
}

async function SeasonsTab({ leagueId, isAdmin }: { leagueId: string; isAdmin: boolean }) {
  const supabase = await createClient()
  const { data: seasons } = await supabase
    .from('seasons')
    .select('id, name, start_date, end_date')
    .eq('league_id', leagueId)
    .order('start_date', { ascending: false })

  return (
    <div>
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-sm font-medium text-zinc-700">Seasons</h2>
        {isAdmin && (
          <Link
            href={`/dashboard/leagues/${leagueId}/seasons/new`}
            className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
          >
            New Season
          </Link>
        )}
      </div>

      {!seasons?.length ? (
        <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No seasons yet.</p>
          {isAdmin && (
            <Link
              href={`/dashboard/leagues/${leagueId}/seasons/new`}
              className="text-sm text-zinc-600 underline underline-offset-2 mt-1 inline-block"
            >
              Create the first season
            </Link>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {seasons.map((s) => (
            <Link
              key={s.id}
              href={`/dashboard/leagues/${leagueId}/seasons/${s.id}`}
              className="flex items-center justify-between p-4 bg-white rounded-lg border border-zinc-200 hover:border-zinc-300 transition-colors"
            >
              <span className="font-medium text-zinc-900">{s.name}</span>
              <span className="text-xs text-zinc-400">
                {s.start_date}{s.end_date ? ` – ${s.end_date}` : ''}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}

async function MembersTab({
  leagueId,
  userId,
  isAdmin,
  showContact,
}: {
  leagueId: string
  userId: string
  isAdmin: boolean
  showContact: boolean
}) {
  const supabase = await createClient()

  const [membersRes, latestSeasonRes] = await Promise.all([
    supabase
      .from('league_memberships')
      .select('role, league_handicap_index, handicap_status, user:users(id, display_name, email, phone)')
      .eq('league_id', leagueId)
      .order('joined_at', { ascending: true }),
    supabase
      .from('seasons')
      .select('id')
      .eq('league_id', leagueId)
      .order('start_date', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])

  const members = membersRes.data ?? []
  const latestSeasonId = latestSeasonRes.data?.id

  // Build user_id → team label map for the most recent season
  const teamByUserId = new Map<string, string>()
  if (latestSeasonId) {
    const { data: teamMembers } = await supabase
      .from('season_team_members')
      .select('user_id, season_team_id')
      .eq('season_id', latestSeasonId)

    if (teamMembers?.length) {
      const stIds = teamMembers.map((m) => m.season_team_id)
      const { data: seasonTeamRows } = await supabase
        .from('season_teams')
        .select('id, name, team_number')
        .in('id', stIds)

      const stMap = new Map(
        (seasonTeamRows ?? []).map((st) => [
          st.id,
          (st.name as string | null) ?? `Team ${st.team_number}`,
        ]),
      )
      for (const tm of teamMembers) {
        const label = stMap.get(tm.season_team_id)
        if (label) teamByUserId.set(tm.user_id, label)
      }
    }
  }

  return (
    <div>
      <h2 className="text-sm font-medium text-zinc-700 mb-4">Members</h2>
      <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-100 bg-zinc-50">
              <th className="px-4 py-3 text-left font-medium text-zinc-600">Name</th>
              <th className="px-4 py-3 text-left font-medium text-zinc-600">Team</th>
              {showContact && <th className="px-4 py-3 text-left font-medium text-zinc-600">Email</th>}
              {showContact && <th className="px-4 py-3 text-left font-medium text-zinc-600">Phone</th>}
              <th className="px-4 py-3 text-left font-medium text-zinc-600">Role</th>
              <th className="px-4 py-3 text-left font-medium text-zinc-600">Handicap</th>
              {isAdmin && <th className="px-4 py-3" />}
            </tr>
          </thead>
          <tbody>
            {(members ?? []).map((m) => {
              const u = m.user as unknown as {
                id: string
                display_name: string
                email: string
                phone: string | null
              } | null
              const teamLabel = u ? (teamByUserId.get(u.id) ?? null) : null
              return (
                <tr key={u?.id} className="border-b border-zinc-100 last:border-0">
                  <td className="px-4 py-3 text-zinc-900">
                    {u?.display_name}
                    {u?.id === userId && (
                      <span className="ml-2 text-xs text-zinc-400">(you)</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-zinc-500">
                    {teamLabel ?? <span className="text-zinc-300">—</span>}
                  </td>
                  {showContact && (
                    <td className="px-4 py-3 text-zinc-500">{u?.email}</td>
                  )}
                  {showContact && (
                    <td className="px-4 py-3 text-zinc-500">
                      {u?.phone ?? <span className="text-zinc-300">—</span>}
                    </td>
                  )}
                  <td className="px-4 py-3 text-zinc-500 capitalize">
                    {(m.role as string).replace(/_/g, ' ')}
                  </td>
                  <td className="px-4 py-3 text-zinc-500">
                    {m.league_handicap_index != null ? (
                      <>
                        {m.league_handicap_index}
                        {m.handicap_status === 'provisional' && (
                          <span className="ml-1 text-xs text-amber-500">provisional</span>
                        )}
                        {m.handicap_status === 'admin_assigned' && (
                          <span className="ml-1 text-xs text-amber-600">override</span>
                        )}
                      </>
                    ) : (
                      <span className="text-zinc-300">—</span>
                    )}
                  </td>
                  {isAdmin && (
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/dashboard/leagues/${leagueId}/members/${u?.id}/handicap`}
                        className="text-xs text-zinc-400 hover:text-zinc-700 transition-colors"
                      >
                        Edit
                      </Link>
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
