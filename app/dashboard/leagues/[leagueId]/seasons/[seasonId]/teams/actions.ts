'use server'

import { z } from 'zod'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getUser } from '@/lib/dal'

export type ActionState =
  | { error?: string; fieldErrors?: Record<string, string[] | undefined> }
  | undefined

async function requireAdminForSeason(
  seasonId: string,
): Promise<{ userId: string; leagueId: string }> {
  const user = await getUser()
  if (!user) throw new Error('Unauthorized')

  const supabase = await createClient()
  const { data: season } = await supabase
    .from('seasons')
    .select('league_id')
    .eq('id', seasonId)
    .single()
  if (!season) throw new Error('Season not found')

  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', season.league_id)
    .eq('user_id', user.id)
    .single()

  if (!membership || membership.role !== 'admin') throw new Error('Forbidden')
  return { userId: user.id, leagueId: season.league_id }
}

// ============================================================
// Create team
// ============================================================

const TeamSchema = z.object({
  season_id: z.string().uuid(),
  team_number: z.coerce.number().int().min(1, 'Team number must be at least 1'),
  name: z.string().trim().optional(),
})

export async function createTeamAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const seasonId = formData.get('season_id') as string
  if (!seasonId) return { error: 'Missing season ID' }

  let leagueId: string
  try {
    const auth = await requireAdminForSeason(seasonId)
    leagueId = auth.leagueId
  } catch {
    return { error: 'Forbidden' }
  }

  const result = TeamSchema.safeParse({
    season_id: seasonId,
    team_number: formData.get('team_number'),
    name: formData.get('name') || undefined,
  })

  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const service = createServiceClient()
  const { error } = await service.from('season_teams').insert({
    season_id: result.data.season_id,
    team_number: result.data.team_number,
    name: result.data.name ?? null,
  })

  if (error) {
    if (error.code === '23505') {
      return { fieldErrors: { team_number: ['A team with this number already exists in this season.'] } }
    }
    return { error: error.message }
  }

  redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/teams`)
}

// ============================================================
// Add member to team
// ============================================================

export async function addTeamMemberAction(formData: FormData): Promise<void> {
  const seasonTeamId = formData.get('season_team_id') as string
  const userId = formData.get('user_id') as string
  const seasonId = formData.get('season_id') as string
  const leagueId = formData.get('league_id') as string
  if (!seasonTeamId || !userId || !seasonId || !leagueId) return

  try {
    await requireAdminForSeason(seasonId)
  } catch {
    return
  }

  const service = createServiceClient()
  // season_id is trigger-populated — do NOT include it here (hard rule 58)
  await service.from('season_team_members').insert({ season_team_id: seasonTeamId, user_id: userId })

  revalidatePath(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/teams`)
}

// ============================================================
// Remove member from team
// ============================================================

export async function removeTeamMemberAction(formData: FormData): Promise<void> {
  const memberId = formData.get('member_id') as string
  const seasonId = formData.get('season_id') as string
  const leagueId = formData.get('league_id') as string
  if (!memberId || !seasonId || !leagueId) return

  try {
    await requireAdminForSeason(seasonId)
  } catch {
    return
  }

  const service = createServiceClient()
  await service.from('season_team_members').delete().eq('id', memberId)

  revalidatePath(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/teams`)
}
