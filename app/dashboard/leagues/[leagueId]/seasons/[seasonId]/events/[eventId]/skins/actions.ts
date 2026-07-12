'use server'

import { revalidatePath } from 'next/cache'
import { getUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { computeAndPersistSkins } from '@/lib/skins'

export type SkinsActionState = { error?: string } | undefined

async function requireAdmin(leagueId: string): Promise<string> {
  const user = await getUser()
  if (!user) throw new Error('Unauthorized')
  const supabase = await createClient()
  const { data: membership } = await supabase
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', user.id)
    .single()
  if (!membership || membership.role !== 'admin') throw new Error('Forbidden')
  return user.id
}

export async function calculateSkinsAction(
  _prev: SkinsActionState,
  formData: FormData,
): Promise<SkinsActionState> {
  const eventId = formData.get('event_id') as string | null
  const leagueId = formData.get('league_id') as string | null
  const seasonId = formData.get('season_id') as string | null

  if (!eventId || !leagueId || !seasonId) return { error: 'Missing parameters' }

  try {
    await requireAdmin(leagueId)
  } catch (e) {
    return { error: (e as Error).message }
  }

  try {
    await computeAndPersistSkins(eventId, leagueId)
  } catch (e) {
    return { error: (e as Error).message }
  }

  revalidatePath(
    `/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}/skins`,
  )
  return undefined
}
