'use server'

import { z } from 'zod'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/server'
import { getUser } from '@/lib/dal'
import { Resend } from 'resend'

export type ActionState =
  | { error?: string; fieldErrors?: Record<string, string[] | undefined> }
  | undefined

// ============================================================
// Authorization helpers
// ============================================================

async function requireLeagueAdmin(leagueId: string): Promise<string> {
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

async function leagueIdForSeason(seasonId: string): Promise<string> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('seasons')
    .select('league_id')
    .eq('id', seasonId)
    .single()
  if (!data) throw new Error('Season not found')
  return data.league_id
}

async function leagueIdForEvent(eventId: string): Promise<string> {
  const supabase = await createClient()
  const { data } = await supabase
    .from('events')
    .select('season_id, seasons(league_id)')
    .eq('id', eventId)
    .single()
  if (!data) throw new Error('Event not found')
  const season = data.seasons as unknown as { league_id: string } | null
  if (!season) throw new Error('Season not found')
  return season.league_id
}

// ============================================================
// League CRUD
// ============================================================

const LeagueSchema = z.object({
  name: z.string().min(1, 'Name is required').trim(),
  roster_contact_visibility: z.enum(['all_members', 'admins_only']),
  score_entry_permission: z.enum(['admins_only', 'group_members_and_admins']),
})

export async function createLeagueAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const user = await getUser()
  if (!user) return { error: 'Not authenticated' }

  const result = LeagueSchema.safeParse({
    name: formData.get('name'),
    roster_contact_visibility: formData.get('roster_contact_visibility'),
    score_entry_permission: formData.get('score_entry_permission'),
  })

  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const service = createServiceClient()

  const { data: league, error: leagueErr } = await service
    .from('leagues')
    .insert({ ...result.data, created_by: user.id })
    .select('id')
    .single()

  if (leagueErr || !league) {
    return { error: leagueErr?.message ?? 'Failed to create league' }
  }

  const { error: memberErr } = await service
    .from('league_memberships')
    .insert({ league_id: league.id, user_id: user.id, role: 'admin' })

  if (memberErr) {
    return { error: memberErr.message }
  }

  redirect(`/dashboard/leagues/${league.id}`)
}

export async function updateLeagueAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const leagueId = formData.get('league_id') as string
  if (!leagueId) return { error: 'Missing league ID' }

  try {
    await requireLeagueAdmin(leagueId)
  } catch {
    return { error: 'Forbidden' }
  }

  const result = LeagueSchema.safeParse({
    name: formData.get('name'),
    roster_contact_visibility: formData.get('roster_contact_visibility'),
    score_entry_permission: formData.get('score_entry_permission'),
  })

  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const service = createServiceClient()
  const { error } = await service
    .from('leagues')
    .update(result.data)
    .eq('id', leagueId)

  if (error) return { error: error.message }

  revalidatePath(`/dashboard/leagues/${leagueId}`)
}

// ============================================================
// Season CRUD
// ============================================================

const SeasonSchema = z.object({
  league_id: z.string().uuid(),
  name: z.string().min(1, 'Name is required').trim(),
  start_date: z.string().min(1, 'Start date is required'),
  end_date: z.string().optional(),
})

export async function createSeasonAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const leagueId = formData.get('league_id') as string
  if (!leagueId) return { error: 'Missing league ID' }

  try {
    await requireLeagueAdmin(leagueId)
  } catch {
    return { error: 'Forbidden' }
  }

  const result = SeasonSchema.safeParse({
    league_id: leagueId,
    name: formData.get('name'),
    start_date: formData.get('start_date'),
    end_date: formData.get('end_date') || undefined,
  })

  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const service = createServiceClient()
  const { data: season, error } = await service
    .from('seasons')
    .insert({
      league_id: result.data.league_id,
      name: result.data.name,
      start_date: result.data.start_date,
      end_date: result.data.end_date ?? null,
    })
    .select('id')
    .single()

  if (error || !season) return { error: error?.message ?? 'Failed to create season' }

  redirect(`/dashboard/leagues/${leagueId}/seasons/${season.id}`)
}

// ============================================================
// Event CRUD
// ============================================================

const EventSchema = z.object({
  season_id: z.string().uuid(),
  event_number: z.coerce.number().int().min(1),
  date: z.string().min(1, 'Date is required'),
  course_tee_id: z.string().uuid('Course tee is required'),
  holes_played: z.coerce.number().int().refine((v) => v === 9 || v === 18, 'Must be 9 or 18'),
  start_hole: z.coerce.number().int().refine((v) => v === 1 || v === 10, 'Must be 1 or 10'),
  format: z.enum(['individual_stroke', 'team_stroke', 'scramble', 'best_ball']),
  team_size: z.coerce.number().int().min(1),
  team_stroke_basis: z.enum(['combined', 'matched']),
  counts_toward_handicap: z.string().transform((v) => v === 'true'),
  sub_scoring_rule: z.enum(['counts_for_sub', 'counts_for_absent']),
  ghost_rule: z.enum(['fixed_penalty', 'short_handed']),
  ghost_penalty_formula: z.enum(['double_par', 'net_double_bogey', 'custom_value']).optional(),
  ghost_penalty_custom_value: z.coerce.number().int().optional(),
  short_handed_points_rule: z.enum(['score_stands_no_penalty', 'forfeit_missing_slot']),
  team_no_show_rule: z.enum(['forfeit_full_points', 'voided']),
  skins_enabled: z.string().transform((v) => v === 'true'),
  skins_buyin_amount: z.coerce.number().min(0).optional(),
  skins_basis: z.enum(['gross', 'net', 'both', 'team']).optional(),
  skins_tie_rule: z.enum(['void_hole', 'carry_over']).optional(),
  points_scoring_basis: z.enum(['gross', 'net']),
  tee_time_start: z.string().min(1, 'Tee time start is required'),
  tee_time_interval_minutes: z.coerce.number().int().min(1),
})

function buildEventPayload(data: z.output<typeof EventSchema>) {
  return {
    season_id: data.season_id,
    event_number: data.event_number,
    date: data.date,
    course_tee_id: data.course_tee_id,
    holes_played: data.holes_played,
    start_hole: data.holes_played === 18 ? 1 : data.start_hole,
    format: data.format,
    team_size: data.team_size,
    team_stroke_basis: data.team_stroke_basis,
    counts_toward_handicap: data.format === 'scramble' ? false : data.counts_toward_handicap,
    sub_scoring_rule: data.sub_scoring_rule,
    ghost_rule: data.ghost_rule,
    ghost_penalty_formula: data.ghost_rule === 'fixed_penalty' ? (data.ghost_penalty_formula ?? null) : null,
    ghost_penalty_custom_value:
      data.ghost_penalty_formula === 'custom_value' ? (data.ghost_penalty_custom_value ?? null) : null,
    short_handed_points_rule: data.short_handed_points_rule,
    team_no_show_rule: data.team_no_show_rule,
    skins_enabled: data.skins_enabled,
    skins_buyin_amount: data.skins_enabled ? (data.skins_buyin_amount ?? null) : null,
    skins_basis: data.skins_enabled ? (data.skins_basis ?? null) : null,
    skins_tie_rule: data.skins_enabled ? (data.skins_tie_rule ?? null) : null,
    points_scoring_basis: data.points_scoring_basis,
    points_rule_version: 'per_hole_1_0.5_0',
    tee_time_start: data.tee_time_start,
    tee_time_interval_minutes: data.tee_time_interval_minutes,
  }
}

function parseEventFormData(formData: FormData) {
  return EventSchema.safeParse({
    season_id: formData.get('season_id'),
    event_number: formData.get('event_number'),
    date: formData.get('date'),
    course_tee_id: formData.get('course_tee_id'),
    holes_played: formData.get('holes_played'),
    start_hole: formData.get('start_hole') || '1',
    format: formData.get('format'),
    team_size: formData.get('team_size') || '1',
    team_stroke_basis: formData.get('team_stroke_basis') || 'combined',
    counts_toward_handicap: formData.get('counts_toward_handicap') || 'false',
    sub_scoring_rule: formData.get('sub_scoring_rule') || 'counts_for_sub',
    ghost_rule: formData.get('ghost_rule') || 'fixed_penalty',
    ghost_penalty_formula: formData.get('ghost_penalty_formula') || undefined,
    ghost_penalty_custom_value: formData.get('ghost_penalty_custom_value') || undefined,
    short_handed_points_rule: formData.get('short_handed_points_rule') || 'score_stands_no_penalty',
    team_no_show_rule: formData.get('team_no_show_rule') || 'forfeit_full_points',
    skins_enabled: formData.get('skins_enabled') || 'false',
    skins_buyin_amount: formData.get('skins_buyin_amount') || undefined,
    skins_basis: formData.get('skins_basis') || undefined,
    skins_tie_rule: formData.get('skins_tie_rule') || undefined,
    points_scoring_basis: formData.get('points_scoring_basis') || 'net',
    tee_time_start: formData.get('tee_time_start'),
    tee_time_interval_minutes: formData.get('tee_time_interval_minutes') || '8',
  })
}

export async function createEventAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const seasonId = formData.get('season_id') as string
  if (!seasonId) return { error: 'Missing season ID' }

  let leagueId: string
  try {
    leagueId = await leagueIdForSeason(seasonId)
    await requireLeagueAdmin(leagueId)
  } catch {
    return { error: 'Forbidden' }
  }

  const result = parseEventFormData(formData)
  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const service = createServiceClient()
  const { data: event, error } = await service
    .from('events')
    .insert(buildEventPayload(result.data))
    .select('id')
    .single()

  if (error || !event) return { error: error?.message ?? 'Failed to create event' }

  redirect(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${event.id}`)
}

export async function updateEventAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const eventId = formData.get('event_id') as string
  const seasonId = formData.get('season_id') as string
  if (!eventId || !seasonId) return { error: 'Missing IDs' }

  let leagueId: string
  try {
    leagueId = await leagueIdForEvent(eventId)
    await requireLeagueAdmin(leagueId)
  } catch {
    return { error: 'Forbidden' }
  }

  const result = parseEventFormData(formData)
  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const service = createServiceClient()
  const { error } = await service
    .from('events')
    .update(buildEventPayload(result.data))
    .eq('id', eventId)

  if (error) return { error: error.message }

  revalidatePath(`/dashboard/leagues/${leagueId}/seasons/${seasonId}/events/${eventId}`)
}

// ============================================================
// League Invites
// ============================================================

function getSiteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'
}

const InviteSchema = z.object({
  league_id: z.string().uuid(),
  role: z.enum(['admin', 'player', 'sub_only']),
  invited_email: z.string().email('Enter a valid email').optional(),
})

export async function createInviteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const leagueId = formData.get('league_id') as string
  if (!leagueId) return { error: 'Missing league ID' }

  let userId: string
  try {
    userId = await requireLeagueAdmin(leagueId)
  } catch {
    return { error: 'Forbidden' }
  }

  const rawEmail = (formData.get('invited_email') as string | null)?.trim() || undefined
  const result = InviteSchema.safeParse({
    league_id: leagueId,
    role: formData.get('role'),
    invited_email: rawEmail,
  })

  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const token = crypto.randomUUID()
  const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString()
  const invitedEmail = result.data.invited_email ?? null

  const service = createServiceClient()
  const { error: insertErr } = await service
    .from('league_invites')
    .insert({
      league_id: leagueId,
      invited_by: userId,
      role: result.data.role,
      invited_email: invitedEmail,
      token,
      expires_at: expiresAt,
    })

  if (insertErr) return { error: insertErr.message }

  if (invitedEmail) {
    const supabase = await createClient()
    const [{ data: inviter }, { data: league }] = await Promise.all([
      supabase.from('users').select('display_name').eq('id', userId).single(),
      supabase.from('leagues').select('name').eq('id', leagueId).single(),
    ])
    const inviterName = inviter?.display_name ?? 'Someone'
    const leagueName = league?.name ?? 'a league'
    const roleLabel = result.data.role.replace(/_/g, ' ')
    const inviteUrl = `${getSiteUrl()}/invite/${token}`

    const resend = new Resend(process.env.RESEND_API_KEY)
    await resend.emails.send({
      from: process.env.RESEND_FROM_EMAIL!,
      to: invitedEmail,
      subject: `${inviterName} invited you to join ${leagueName} on YourLeagueApp`,
      text: `${inviterName} has invited you to join "${leagueName}" on YourLeagueApp as a ${roleLabel}.

Click the link below to accept:
${inviteUrl}

This invite expires in 14 days. If you weren't expecting this, you can safely ignore it.`,
    })
  }

  redirect(`/dashboard/leagues/${leagueId}/invites`)
}

export async function revokeInviteAction(formData: FormData): Promise<void> {
  const inviteId = formData.get('invite_id') as string
  const leagueId = formData.get('league_id') as string
  if (!inviteId || !leagueId) return

  try {
    await requireLeagueAdmin(leagueId)
  } catch {
    return
  }

  const service = createServiceClient()
  await service
    .from('league_invites')
    .update({ status: 'revoked' })
    .eq('id', inviteId)
    .eq('league_id', leagueId)

  revalidatePath(`/dashboard/leagues/${leagueId}/invites`)
}

export async function acceptInviteAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const token = formData.get('token') as string
  if (!token) return { error: 'Invalid invite link.' }

  const user = await getUser()
  if (!user) return { error: 'You must be signed in to accept this invite.' }

  const service = createServiceClient()
  const { data: invite } = await service
    .from('league_invites')
    .select('id, league_id, role, status, expires_at, accepted_at')
    .eq('token', token)
    .single()

  if (
    !invite ||
    invite.status !== 'pending' ||
    invite.accepted_at ||
    new Date(invite.expires_at) < new Date()
  ) {
    return { error: 'This invite link is invalid or has expired.' }
  }

  const { data: existing } = await service
    .from('league_memberships')
    .select('id')
    .eq('league_id', invite.league_id)
    .eq('user_id', user.id)
    .maybeSingle()

  if (!existing) {
    const { error: memberErr } = await service
      .from('league_memberships')
      .insert({ league_id: invite.league_id, user_id: user.id, role: invite.role })

    if (memberErr) return { error: memberErr.message }
  }

  await service
    .from('league_invites')
    .update({ status: 'accepted', accepted_at: new Date().toISOString(), accepted_by: user.id })
    .eq('id', invite.id)

  redirect(`/dashboard/leagues/${invite.league_id}`)
}
