import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import EditCourseForm from './_components/edit-course-form'

interface Props {
  params: Promise<{ courseId: string }>
}

export default async function EditCoursePage({ params }: Props) {
  const { courseId } = await params
  const user = await requireUser()
  const supabase = await createClient()

  const { data: course } = await supabase
    .from('courses')
    .select('id, name, created_by')
    .eq('id', courseId)
    .single()

  if (!course || course.created_by !== user.id) redirect('/dashboard/courses')

  return (
    <div className="max-w-sm">
      <div className="mb-6">
        <Link
          href={`/dashboard/courses/${courseId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {course.name}
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">Edit Course</h1>
      </div>
      <EditCourseForm courseId={courseId} defaultName={course.name} />
    </div>
  )
}
