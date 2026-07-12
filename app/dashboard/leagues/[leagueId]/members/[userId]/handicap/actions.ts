'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getUser } from '@/lib/dal'
import { createServiceClient } from '@/lib/supabase/server'

export type OverrideResult = { error?: string } | undefined

async function requireLeagueAdmin(leagueId: string, actingUserId: string): Promise<void> {
  const service = createServiceClient()
  const { data } = await service
    .from('league_memberships')
    .select('role')
    .eq('league_id', leagueId)
    .eq('user_id', actingUserId)
    .single()
  if (!data || data.role !== 'admin') throw new Error('Admin required')
}

// ============================================================
// Set override
// ============================================================

const SetOverrideSchema = z.object({
  league_id: z.string().uuid(),
  target_user_id: z.string().uuid(),
  value: z.coerce.number().min(-10).max(54),
})

export async function setHandicapOverrideAction(
  _prev: OverrideResult,
  formData: FormData,
): Promise<OverrideResult> {
  const user = await getUser()
  if (!user) return { error: 'Not authenticated' }

  const parsed = SetOverrideSchema.safeParse({
    league_id: formData.get('league_id'),
    target_user_id: formData.get('target_user_id'),
    value: formData.get('value'),
  })
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const { league_id, target_user_id, value } = parsed.data

  try {
    await requireLeagueAdmin(league_id, user.id)
  } catch {
    return { error: 'Admin access required' }
  }

  const service = createServiceClient()

  // Hard rule 42: setting an override copies the value directly into league_handicap_index
  // so every consumer reads that one column — no branching on handicap_status needed elsewhere.
  const { error } = await service
    .from('league_memberships')
    .update({
      manual_override_value: value,
      league_handicap_index: value,
      handicap_status: 'admin_assigned',
      manual_override_by: user.id,
      manual_override_at: new Date().toISOString(),
    })
    .eq('league_id', league_id)
    .eq('user_id', target_user_id)

  if (error) return { error: error.message }

  revalidatePath(`/dashboard/leagues/${league_id}/members/${target_user_id}/handicap`)
  revalidatePath(`/dashboard/leagues/${league_id}`)
  return undefined
}

// ============================================================
// Clear override
// ============================================================

const ClearOverrideSchema = z.object({
  league_id: z.string().uuid(),
  target_user_id: z.string().uuid(),
})

export async function clearHandicapOverrideAction(formData: FormData): Promise<void> {
  const user = await getUser()
  if (!user) return

  const parsed = ClearOverrideSchema.safeParse({
    league_id: formData.get('league_id'),
    target_user_id: formData.get('target_user_id'),
  })
  if (!parsed.success) return

  const { league_id, target_user_id } = parsed.data

  try {
    await requireLeagueAdmin(league_id, user.id)
  } catch {
    return
  }

  const service = createServiceClient()

  // Hard rule 42: flip handicap_status away from 'admin_assigned' BEFORE calling
  // recompute_league_handicap — if recompute runs while status is still 'admin_assigned'
  // it will skip the update and leave the override value in place.
  await service
    .from('league_memberships')
    .update({
      manual_override_value: null,
      manual_override_by: null,
      manual_override_at: null,
      handicap_status: 'provisional', // recompute will correct to 'official' if warranted
    })
    .eq('league_id', league_id)
    .eq('user_id', target_user_id)

  // Trigger recompute via RPC — updates league_handicap_index from handicap_history
  await service.rpc('recompute_league_handicap', {
    p_league_id: league_id,
    p_user_id: target_user_id,
  })

  revalidatePath(`/dashboard/leagues/${league_id}/members/${target_user_id}/handicap`)
  revalidatePath(`/dashboard/leagues/${league_id}`)
}
