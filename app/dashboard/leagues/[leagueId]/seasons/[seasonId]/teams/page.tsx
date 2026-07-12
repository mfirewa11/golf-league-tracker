import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import CreateTeamForm from './_components/create-team-form'
import { addTeamMemberAction, removeTeamMemberAction } from './actions'

interface Props {
  params: Promise<{ leagueId: string; seasonId: string }>
}

export default async function TeamsPage({ params }: Props) {
  const { leagueId, seasonId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()

  if (!membership) redirect('/dashboard')
  const isAdmin = membership.role === 'admin'

  const { data: season } = await supabase
    .from('seasons')
    .select('id, name, league_id')
    .eq('id', seasonId)
    .single()

  if (!season || season.league_id !== leagueId) redirect(`/dashboard/leagues/${leagueId}`)

  // Fetch teams with members (service client to avoid RLS issues on nested joins)
  const service = createServiceClient()

  const { data: teams } = await service
    .from('season_teams')
    .select('id, team_number, name')
    .eq('season_id', seasonId)
    .order('team_number')

  const { data: allMembers } = await service
    .from('season_team_members')
    .select('id, user_id, season_team_id, users(display_name)')
    .eq('season_id', seasonId)

  // All league members
  const { data: leagueMembers } = await service
    .from('league_memberships')
    .select('user_id, users(display_name)')
    .eq('league_id', leagueId)

  // Users already assigned to a team in this season
  const assignedUserIds = new Set((allMembers ?? []).map((m) => m.user_id))

  // Unassigned league members (can be added to any team)
  const unassigned = (leagueMembers ?? []).filter((lm) => !assignedUserIds.has(lm.user_id))

  const nextTeamNumber = ((teams ?? []).at(-1)?.team_number ?? 0) + 1

  return (
    <div>
      <div className="mb-6">
        <Link
          href={`/dashboard/leagues/${leagueId}/seasons/${seasonId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {season.name}
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Teams</h1>
        <p className="text-sm text-zinc-400 mt-0.5">Manage season teams and roster assignments</p>
      </div>

      {/* Unassigned members notice */}
      {unassigned.length > 0 && (
        <div className="mb-4 rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
          {unassigned.length} league member{unassigned.length > 1 ? 's' : ''} not yet assigned to a
          team:{' '}
          {unassigned
            .map((m) => (m.users as unknown as { display_name: string } | null)?.display_name ?? '?')
            .join(', ')}
        </div>
      )}

      {/* Teams list */}
      {!teams?.length ? (
        <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg mb-4">
          <p className="text-sm text-zinc-400">No teams yet. Create the first one below.</p>
        </div>
      ) : (
        <div className="space-y-3 mb-6">
          {teams.map((team) => {
            const teamMembers = (allMembers ?? []).filter((m) => m.season_team_id === team.id)
            const availableForTeam = unassigned // all unassigned can join any team

            return (
              <div key={team.id} className="rounded-lg border border-zinc-200 bg-white overflow-hidden">
                <div className="flex items-center justify-between px-4 py-3 bg-zinc-50 border-b border-zinc-100">
                  <span className="text-sm font-medium text-zinc-900">
                    Team {team.team_number}
                    {team.name && (
                      <span className="ml-2 text-zinc-500 font-normal">— {team.name}</span>
                    )}
                  </span>
                  <span className="text-xs text-zinc-400">
                    {teamMembers.length} member{teamMembers.length !== 1 ? 's' : ''}
                  </span>
                </div>

                <div className="px-4 py-3 space-y-2">
                  {teamMembers.length === 0 ? (
                    <p className="text-xs text-zinc-400">No members yet.</p>
                  ) : (
                    teamMembers.map((m) => {
                      const name =
                        (m.users as unknown as { display_name: string } | null)?.display_name ?? '?'
                      return (
                        <div key={m.id} className="flex items-center justify-between">
                          <span className="text-sm text-zinc-800">{name}</span>
                          {isAdmin && (
                            <form action={removeTeamMemberAction}>
                              <input type="hidden" name="member_id" value={m.id} />
                              <input type="hidden" name="season_id" value={seasonId} />
                              <input type="hidden" name="league_id" value={leagueId} />
                              <button
                                type="submit"
                                className="text-xs text-zinc-400 hover:text-red-600 transition-colors"
                              >
                                Remove
                              </button>
                            </form>
                          )}
                        </div>
                      )
                    })
                  )}

                  {isAdmin && availableForTeam.length > 0 && (
                    <form action={addTeamMemberAction} className="flex gap-2 items-center pt-1">
                      <input type="hidden" name="season_team_id" value={team.id} />
                      <input type="hidden" name="season_id" value={seasonId} />
                      <input type="hidden" name="league_id" value={leagueId} />
                      <select
                        name="user_id"
                        className="flex-1 rounded-md border border-zinc-300 px-2 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-zinc-400 text-zinc-700"
                      >
                        {availableForTeam.map((m) => {
                          const name =
                            (m.users as unknown as { display_name: string } | null)
                              ?.display_name ?? '?'
                          return (
                            <option key={m.user_id} value={m.user_id}>
                              {name}
                            </option>
                          )
                        })}
                      </select>
                      <button
                        type="submit"
                        className={cn(
                          buttonVariants({ variant: 'outline', size: 'xs' }),
                        )}
                      >
                        Add
                      </button>
                    </form>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Create team form (admin only) */}
      {isAdmin && (
        <CreateTeamForm
          seasonId={seasonId}
          leagueId={leagueId}
          nextTeamNumber={nextTeamNumber}
        />
      )}
    </div>
  )
}
