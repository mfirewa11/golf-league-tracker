import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import EditTeeForm from './_components/edit-tee-form'

interface Props {
  params: Promise<{ courseId: string; teeId: string }>
}

export default async function EditTeePage({ params }: Props) {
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

  return (
    <div className="max-w-md">
      <div className="mb-6">
        <Link
          href={`/dashboard/courses/${courseId}/tees/${teeId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {tee.name} tee
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Edit Tee</h1>
      </div>
      <EditTeeForm
        courseId={courseId}
        teeId={teeId}
        defaultValues={{
          name: tee.name,
          course_rating: tee.course_rating,
          slope_rating: tee.slope_rating,
          front9_course_rating: tee.front9_course_rating,
          front9_slope_rating: tee.front9_slope_rating,
          back9_course_rating: tee.back9_course_rating,
          back9_slope_rating: tee.back9_slope_rating,
        }}
      />
    </div>
  )
}
