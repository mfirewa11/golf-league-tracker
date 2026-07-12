import Link from 'next/link'
import { requireUser } from '@/lib/dal'
import { logoutAction } from '@/app/(auth)/actions'
import { Button } from '@/components/ui/button'

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser()

  return (
    <div className="min-h-screen bg-zinc-50">
      <header className="bg-white border-b border-zinc-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-6">
            <Link href="/dashboard" className="text-sm font-semibold text-zinc-900 hover:text-zinc-700 transition-colors">
              YourLeagueApp
            </Link>
            <Link href="/dashboard/courses" className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
              Courses
            </Link>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-sm text-zinc-500">{user.display_name}</span>
            <form action={logoutAction}>
              <Button type="submit" variant="outline" size="sm">Sign out</Button>
            </form>
          </div>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
        {children}
      </main>
    </div>
  )
}
