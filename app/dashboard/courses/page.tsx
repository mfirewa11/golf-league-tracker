import Link from 'next/link'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export default async function CoursesPage() {
  const user = await requireUser()
  const supabase = await createClient()

  const { data: courses } = await supabase
    .from('courses')
    .select('id, name')
    .eq('created_by', user.id)
    .order('name', { ascending: true })

  return (
    <div>
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold text-zinc-900">Your Courses</h1>
        <Link
          href="/dashboard/courses/new"
          className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
        >
          New Course
        </Link>
      </div>

      {!courses?.length ? (
        <div className="text-center py-16 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No courses yet.</p>
          <Link
            href="/dashboard/courses/new"
            className="text-sm text-zinc-600 underline underline-offset-2 mt-1 inline-block"
          >
            Add your first course
          </Link>
        </div>
      ) : (
        <div className="space-y-2">
          {courses.map((c) => (
            <Link
              key={c.id}
              href={`/dashboard/courses/${c.id}`}
              className="flex items-center p-4 bg-white rounded-lg border border-zinc-200 hover:border-zinc-300 transition-colors"
            >
              <span className="font-medium text-zinc-900">{c.name}</span>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
