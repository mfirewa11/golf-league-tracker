'use server'

import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import { headers } from 'next/headers'

export type AuthState =
  | { error?: string; fieldErrors?: Record<string, string[] | undefined>; success?: string }
  | undefined

const LoginSchema = z.object({
  email: z.string().email('Please enter a valid email.').trim(),
  password: z.string().min(1, 'Password is required.'),
})

const MagicLinkSchema = z.object({
  email: z.string().email('Please enter a valid email.').trim(),
})

const SignupSchema = z.object({
  display_name: z.string().min(2, 'Name must be at least 2 characters.').trim(),
  email: z.string().email('Please enter a valid email.').trim(),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
})

function getOrigin(headersList: Awaited<ReturnType<typeof headers>>) {
  const host = headersList.get('host') ?? 'localhost:3000'
  const proto = host.startsWith('localhost') ? 'http' : 'https'
  return `${proto}://${host}`
}

export async function loginAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const result = LoginSchema.safeParse({
    email: formData.get('email'),
    password: formData.get('password'),
  })

  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithPassword(result.data)

  if (error) {
    return { error: error.message }
  }

  const redirectTo = formData.get('redirect') as string | null
  redirect(redirectTo && redirectTo.startsWith('/') ? redirectTo : '/dashboard')
}

export async function magicLinkAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const result = MagicLinkSchema.safeParse({ email: formData.get('email') })

  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const origin = getOrigin(await headers())
  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithOtp({
    email: result.data.email,
    options: {
      shouldCreateUser: false,
      emailRedirectTo: `${origin}/callback`,
    },
  })

  if (error) {
    return { error: error.message }
  }

  return { success: 'Check your email for a sign-in link.' }
}

export async function signupAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const result = SignupSchema.safeParse({
    display_name: formData.get('display_name'),
    email: formData.get('email'),
    password: formData.get('password'),
  })

  if (!result.success) {
    return { fieldErrors: result.error.flatten().fieldErrors }
  }

  const origin = getOrigin(await headers())
  const supabase = await createClient()
  const { data, error } = await supabase.auth.signUp({
    email: result.data.email,
    password: result.data.password,
    options: {
      data: { display_name: result.data.display_name },
      emailRedirectTo: `${origin}/callback`,
    },
  })

  if (error) {
    return { error: error.message }
  }

  // Auto-confirmed (email confirmation disabled in Supabase project)
  if (data.session) {
    const redirectTo = formData.get('redirect') as string | null
    redirect(redirectTo && redirectTo.startsWith('/') ? redirectTo : '/dashboard')
  }

  return { success: 'Check your email to confirm your account.' }
}

export async function logoutAction() {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/login')
}
