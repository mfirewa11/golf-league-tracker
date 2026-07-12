'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getUser } from '@/lib/dal'
import { createClient, createServiceClient } from '@/lib/supabase/server'

export type LedgerActionState = { error: string } | { success: true } | undefined

const AddEntrySchema = z.object({
  league_id: z.string().uuid(),
  user_id: z.string().uuid(),
  type: z.enum(['dues_in', 'adjustment']),
  amount: z.coerce.number(),
  note: z.string().max(200).optional(),
})

async function requireAdmin(leagueId: string): Promise<void> {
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
}

export async function addLedgerEntryAction(
  _prev: LedgerActionState,
  formData: FormData,
): Promise<LedgerActionState> {
  const raw = {
    league_id: formData.get('league_id'),
    user_id: formData.get('user_id'),
    type: formData.get('type'),
    amount: formData.get('amount'),
    note: formData.get('note') || undefined,
  }

  const result = AddEntrySchema.safeParse(raw)
  if (!result.success) return { error: result.error.issues[0]?.message ?? 'Invalid input' }

  const { league_id, user_id, type, amount, note } = result.data

  try {
    await requireAdmin(league_id)
  } catch (e) {
    return { error: (e as Error).message }
  }

  const service = createServiceClient()
  const { error } = await service.from('ledger_entries').insert({
    league_id,
    user_id,
    type,
    amount,
    note: note ?? null,
  })

  if (error) return { error: error.message }

  revalidatePath(`/dashboard/leagues/${league_id}/treasury`)
  return { success: true }
}

export async function deleteLedgerEntryAction(formData: FormData): Promise<void> {
  const entryId = formData.get('entry_id') as string | null
  const leagueId = formData.get('league_id') as string | null
  if (!entryId || !leagueId) return

  try {
    await requireAdmin(leagueId)
  } catch {
    return
  }

  const service = createServiceClient()
  await service
    .from('ledger_entries')
    .delete()
    .eq('id', entryId)
    .eq('league_id', leagueId)
    .neq('type', 'skins_payout')

  revalidatePath(`/dashboard/leagues/${leagueId}/treasury`)
}
