'use client'

import { useActionState } from 'react'
import { Button } from '@/components/ui/button'
import { upsertHolesAction } from '@/app/dashboard/courses/actions'

interface Hole {
  hole_number: number
  par: number
  stroke_index: number
}

interface Props {
  courseId: string
  teeId: string
  holesCount: number
  existingHoles: Hole[]
}

export default function HoleEntryForm({
  courseId,
  teeId,
  holesCount,
  existingHoles,
}: Props) {
  const [state, formAction, isPending] = useActionState(upsertHolesAction, undefined)

  const byHoleNumber: Record<number, Hole> = {}
  for (const h of existingHoles) {
    byHoleNumber[h.hole_number] = h
  }

  return (
    <form action={formAction}>
      <input type="hidden" name="tee_id" value={teeId} />
      <input type="hidden" name="course_id" value={courseId} />
      <input type="hidden" name="holes_count" value={holesCount} />

      {state?.error && (
        <p className="text-sm text-red-600 mb-4">{state.error}</p>
      )}

      <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white mb-6">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-zinc-100 bg-zinc-50">
              <th className="px-4 py-3 text-left font-medium text-zinc-600 w-16">Hole</th>
              <th className="px-4 py-3 text-left font-medium text-zinc-600">Par (3–6)</th>
              <th className="px-4 py-3 text-left font-medium text-zinc-600">
                Stroke index (1–18)
              </th>
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: holesCount }, (_, i) => i + 1).map((hole) => {
              const existing = byHoleNumber[hole]
              const parError = state?.fieldErrors?.[`par_${hole}`]
              const siError = state?.fieldErrors?.[`stroke_index_${hole}`]
              return (
                <tr key={hole} className="border-b border-zinc-100 last:border-0">
                  <td className="px-4 py-2 text-zinc-600 font-medium">{hole}</td>
                  <td className="px-4 py-2">
                    <input
                      name={`par_${hole}`}
                      type="number"
                      min="3"
                      max="6"
                      required
                      defaultValue={existing?.par ?? ''}
                      aria-invalid={parError ? 'true' : undefined}
                      className="w-20 rounded border border-zinc-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900 aria-[invalid=true]:border-red-400"
                    />
                    {parError && (
                      <p className="text-xs text-red-600 mt-0.5">{parError[0]}</p>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <input
                      name={`stroke_index_${hole}`}
                      type="number"
                      min="1"
                      max="18"
                      required
                      defaultValue={existing?.stroke_index ?? ''}
                      aria-invalid={siError ? 'true' : undefined}
                      className="w-20 rounded border border-zinc-200 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-zinc-900 aria-[invalid=true]:border-red-400"
                    />
                    {siError && (
                      <p className="text-xs text-red-600 mt-0.5">{siError[0]}</p>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <Button type="submit" disabled={isPending}>
        {isPending ? 'Saving…' : 'Save holes'}
      </Button>
    </form>
  )
}
