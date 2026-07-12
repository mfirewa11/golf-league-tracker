import Link from 'next/link'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export default async function DashboardPage() {
  const user = await requireUser()
  const supabase = await createClient()

  const { data: memberships } = await supabase
    .from('league_memberships')
    .select('role, joined_at, league:leagues(id, name, created_at)')
    .eq('user_id', user.id)
    .order('joined_at', { ascending: false })

  const leagues = (memberships ?? []).map((m) => ({
    ...(m.league as unknown as { id: string; name: string; created_at: string }),
    role: m.role as string,
  }))

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold text-zinc-900">Your Leagues</h1>
        <Link
          href="/dashboard/leagues/new"
          className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
        >
          New League
        </Link>
      </div>

      {leagues.length === 0 ? (
        <div className="text-center py-16 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No leagues yet.</p>
          <Link
            href="/dashboard/leagues/new"
            className="text-sm text-zinc-600 underline underline-offset-2 mt-1 inline-block"
          >
            Create your first league
          </Link>
        </div>
      ) : (
        <div className="space-y-2">
          {leagues.map((league) => (
            <Link
              key={league.id}
              href={`/dashboard/leagues/${league.id}`}
              className="flex items-center justify-between p-4 bg-white rounded-lg border border-zinc-200 hover:border-zinc-300 transition-colors"
            >
              <span className="font-medium text-zinc-900">{league.name}</span>
              <span className="text-xs text-zinc-400 capitalize">
                {league.role.replace(/_/g, ' ')}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
