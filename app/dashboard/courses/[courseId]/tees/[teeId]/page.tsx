import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

interface Props {
  params: Promise<{ courseId: string; teeId: string }>
}

export default async function TeeDetailPage({ params }: Props) {
  const { courseId, teeId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  const { data: tee } = await supabase
    .from('course_tees')
    .select(
      'id, name, course_rating, slope_rating, front9_course_rating, front9_slope_rating, back9_course_rating, back9_slope_rating, courses(id, name, created_by)',
    )
    .eq('id', teeId)
    .single()

  const course = tee?.courses as unknown as {
    id: string
    name: string
    created_by: string
  } | null

  if (!tee || !course || course.created_by !== user.id) {
    redirect(`/dashboard/courses/${courseId}`)
  }

  const { data: holes } = await supabase
    .from('course_holes')
    .select('hole_number, par, stroke_index')
    .eq('course_tee_id', teeId)
    .order('hole_number', { ascending: true })

  return (
    <div>
      <div className="mb-6">
        <Link
          href={`/dashboard/courses/${courseId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {course.name}
        </Link>
        <div className="flex items-center justify-between mt-1">
          <h1 className="text-xl font-semibold text-zinc-900">{tee.name} tee</h1>
          <div className="flex gap-2">
            <Link
              href={`/dashboard/courses/${courseId}/tees/${teeId}/edit`}
              className={cn(buttonVariants({ variant: 'outline', size: 'sm' }))}
            >
              Edit tee
            </Link>
            <Link
              href={`/dashboard/courses/${courseId}/tees/${teeId}/holes`}
              className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}
            >
              {holes?.length ? 'Edit holes' : 'Enter holes'}
            </Link>
          </div>
        </div>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-8">
        <div className="bg-white rounded-lg border border-zinc-200 p-4">
          <dt className="text-xs text-zinc-500 mb-1">Rating (18)</dt>
          <dd className="text-sm font-medium text-zinc-900">{tee.course_rating}</dd>
        </div>
        <div className="bg-white rounded-lg border border-zinc-200 p-4">
          <dt className="text-xs text-zinc-500 mb-1">Slope (18)</dt>
          <dd className="text-sm font-medium text-zinc-900">{tee.slope_rating}</dd>
        </div>
        {tee.front9_course_rating != null && (
          <div className="bg-white rounded-lg border border-zinc-200 p-4">
            <dt className="text-xs text-zinc-500 mb-1">Front 9 rating / slope</dt>
            <dd className="text-sm font-medium text-zinc-900">
              {tee.front9_course_rating} / {tee.front9_slope_rating}
            </dd>
          </div>
        )}
        {tee.back9_course_rating != null && (
          <div className="bg-white rounded-lg border border-zinc-200 p-4">
            <dt className="text-xs text-zinc-500 mb-1">Back 9 rating / slope</dt>
            <dd className="text-sm font-medium text-zinc-900">
              {tee.back9_course_rating} / {tee.back9_slope_rating}
            </dd>
          </div>
        )}
      </dl>

      <h2 className="text-sm font-medium text-zinc-700 mb-3">Holes</h2>

      {!holes?.length ? (
        <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No hole data entered yet.</p>
          <Link
            href={`/dashboard/courses/${courseId}/tees/${teeId}/holes`}
            className="text-sm text-zinc-600 underline underline-offset-2 mt-1 inline-block"
          >
            Enter hole data
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50">
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Hole</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Par</th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">Stroke index</th>
              </tr>
            </thead>
            <tbody>
              {holes.map((h) => (
                <tr key={h.hole_number} className="border-b border-zinc-100 last:border-0">
                  <td className="px-4 py-3 text-zinc-900">{h.hole_number}</td>
                  <td className="px-4 py-3 text-zinc-600">{h.par}</td>
                  <td className="px-4 py-3 text-zinc-600">{h.stroke_index}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
