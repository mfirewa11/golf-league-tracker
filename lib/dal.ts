import 'server-only'
import { cache } from 'react'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

export type UserProfile = {
  id: string
  email: string
  display_name: string
}

/**
 * Returns the signed-in user's public profile, or null if not authenticated.
 * Memoized per render pass via React cache().
 */
export const getUser = cache(async (): Promise<UserProfile | null> => {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError) console.error('[getUser] auth error:', authError.message)
  if (!user) return null

  const { data, error: dbError } = await supabase
    .from('users')
    .select('id, email, display_name')
    .eq('id', user.id)
    .single()
  if (dbError) console.error('[getUser] db error:', dbError.message, dbError.code)

  return data ?? null
})

/**
 * Like getUser(), but redirects to /login if not authenticated.
 * Use in Server Components and Route Handlers that require auth.
 */
export async function requireUser(): Promise<UserProfile> {
  const user = await getUser()
  if (!user) redirect('/login')
  return user
}
