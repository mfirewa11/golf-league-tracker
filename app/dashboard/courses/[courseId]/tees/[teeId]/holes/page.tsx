import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/dal'
import { createClient } from '@/lib/supabase/server'
import HoleEntryForm from './_components/hole-entry-form'

interface Props {
  params: Promise<{ courseId: string; teeId: string }>
  searchParams: Promise<{ holes?: string }>
}

export default async function HolesPage({ params, searchParams }: Props) {
  const { courseId, teeId } = await params
  const { holes: holesParam } = await searchParams
  const user = await requireUser()
  const supabase = await createClient()

  const { data: tee } = await supabase
    .from('course_tees')
    .select('id, name, courses(id, name, created_by)')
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

  const { data: existingHoles } = await supabase
    .from('course_holes')
    .select('hole_number, par, stroke_index')
    .eq('course_tee_id', teeId)
    .order('hole_number', { ascending: true })

  const existingCount = existingHoles?.length ?? 0
  const holesCount =
    existingCount > 0 ? existingCount : parseInt(holesParam ?? '18', 10) === 9 ? 9 : 18

  return (
    <div>
      <div className="mb-6">
        <Link
          href={`/dashboard/courses/${courseId}/tees/${teeId}`}
          className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors"
        >
          ← {tee.name} tee
        </Link>
        <h1 className="text-xl font-semibold text-zinc-900 mt-1">
          {existingCount > 0 ? 'Edit Holes' : 'Enter Holes'}
        </h1>
      </div>

      <HoleEntryForm
        courseId={courseId}
        teeId={teeId}
        holesCount={holesCount}
        existingHoles={existingHoles ?? []}
      />
    </div>
  )
}
