import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface Props {
  params: Promise<{ courseId: string }>
}

export default async function CourseDetailPage({ params }: Props) {
  const { courseId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  const { data: course } = await supabase
    .from('courses')
    .select('id, name, created_by')
    .eq('id', courseId)
    .single()

  if (!course || course.created_by !== user.id) redirect('/dashboard/courses')

  const { data: tees } = await supabase
    .from('course_tees')
    .select('id, name, course_rating, slope_rating')
    .eq('course_id', courseId)
    .order('name', { ascending: true })

  return (
    <div>
      <div className="mb-6">
        <Link
          href="/dashboard/courses"
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← Courses
        </Link>
        <div className="flex items-center justify-between mt-1">
          <h1 className="text-xl font-semibold text-zinc-900">{course.name}</h1>
          <div className="flex gap-2">
            <Link
              href={`/dashboard/courses/${courseId}/edit`}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              Edit
            </Link>
            <Link
              href={`/dashboard/courses/${courseId}/tees/new`}
              className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
            >
              Add tee
            </Link>
          </div>
        </div>
      </div>

      <h2 className="text-sm font-medium text-zinc-700 mb-3">Tees</h2>

      {!tees?.length ? (
        <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No tees yet.</p>
          <Link
            href={`/dashboard/courses/${courseId}/tees/new`}
            className="text-sm text-zinc-600 underline underline-offset-2 mt-1 inline-block"
          >
            Add the first tee
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50">
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Tee</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Rating</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Slope</th>
              </tr>
            </thead>
            <tbody>
              {tees.map((t) => (
                <tr
                  key={t.id}
                  className="border-b border-zinc-100 last:border-0 hover:bg-zinc-50 transition-colors"
                >
                  <td className="px-4 py-3">
                    <Link
                      href={`/dashboard/courses/${courseId}/tees/${t.id}`}
                      className="font-medium text-zinc-900 hover:underline"
                    >
                      {t.name}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-zinc-600">{t.course_rating}</td>
                  <td className="px-4 py-3 text-zinc-600">{t.slope_rating}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
