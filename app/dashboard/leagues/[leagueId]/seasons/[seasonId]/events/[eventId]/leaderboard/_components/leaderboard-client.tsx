'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

export interface LeaderboardRow {
  key: string
  label: string
  isFinished: boolean
  holesCompleted: number
  grossTotal: number | null
  netTotal: number | null
  parForHolesPlayed: number | null
}

interface Props {
  rows: LeaderboardRow[]
  format: string
  totalHoles: number
}

function formatToPar(total: number | null, par: number | null): string {
  if (total === null || par === null) return '—'
  const diff = total - par
  if (diff === 0) return 'E'
  return diff > 0 ? `+${diff}` : String(diff)
}

function toParClassName(total: number | null, par: number | null): string {
  if (total === null || par === null) return 'text-zinc-400'
  const diff = total - par
  if (diff < 0) return 'text-emerald-700 font-semibold'
  if (diff === 0) return 'text-zinc-900 font-semibold'
  return 'text-zinc-700'
}

export default function LeaderboardClient({ rows, format, totalHoles }: Props) {
  const router = useRouter()
  const [basis, setBasis] = useState<'gross' | 'net'>('gross')

  useEffect(() => {
    const id = setInterval(() => router.refresh(), 30_000)
    return () => clearInterval(id)
  }, [router])

  const isScramble = format === 'scramble'

  function selectedScore(row: LeaderboardRow): number | null {
    if (isScramble || basis === 'gross') return row.grossTotal
    return row.netTotal
  }

  const sorted = [...rows].sort((a, b) => {
    const aScore = selectedScore(a)
    const bScore = selectedScore(b)
    if (aScore === null && bScore === null) return b.holesCompleted - a.holesCompleted
    if (aScore === null) return 1
    if (bScore === null) return -1
    if (aScore !== bScore) return aScore - bScore
    // Tiebreak: more holes played ranks higher (further along in the round)
    return b.holesCompleted - a.holesCompleted
  })

  // Compute rank numbers — only rows with a score get a position; unstarted rows show "—"
  let rankCounter = 0
  let prevScore: number | null = undefined as unknown as number | null
  const ranks = sorted.map((row) => {
    const score = selectedScore(row)
    if (score === null) return '—'
    if (score !== prevScore) {
      rankCounter++
      prevScore = score
    }
    return rankCounter
  })

  return (
    <div>
      {!isScramble && (
        <div className="mb-4 inline-flex rounded-md border border-zinc-200 bg-zinc-50 p-0.5 gap-0.5">
          <button
            onClick={() => setBasis('gross')}
            className={`px-3 py-1.5 text-sm rounded font-medium transition-colors ${
              basis === 'gross'
                ? 'bg-white shadow-sm text-zinc-900'
                : 'text-zinc-500 hover:text-zinc-700'
            }`}
          >
            Gross
          </button>
          <button
            onClick={() => setBasis('net')}
            className={`px-3 py-1.5 text-sm rounded font-medium transition-colors ${
              basis === 'net'
                ? 'bg-white shadow-sm text-zinc-900'
                : 'text-zinc-500 hover:text-zinc-700'
            }`}
          >
            Net
          </button>
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="text-center py-12 border border-dashed border-zinc-200 rounded-lg">
          <p className="text-sm text-zinc-400">No players in this event yet.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50">
                <th className="w-8 px-3 py-3 text-center text-xs font-medium text-zinc-500">
                  #
                </th>
                <th className="px-4 py-3 text-left font-medium text-zinc-600">
                  {isScramble ? 'Team' : 'Player'}
                </th>
                <th className="px-4 py-3 text-right font-medium text-zinc-600">Score</th>
                <th className="px-4 py-3 text-right font-medium text-zinc-600">Total</th>
                <th className="px-4 py-3 text-right font-medium text-zinc-600">Thru</th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((row, i) => {
                const score = selectedScore(row)
                const toPar = formatToPar(score, row.parForHolesPlayed)
                const toParCls = toParClassName(score, row.parForHolesPlayed)
                const thru = row.isFinished
                  ? 'F'
                  : row.holesCompleted === 0
                  ? '—'
                  : `${row.holesCompleted}`
                const isNoScore = score === null

                return (
                  <tr
                    key={row.key}
                    className="border-b border-zinc-100 last:border-0"
                  >
                    <td className="w-8 px-3 py-3 text-center text-xs text-zinc-400 tabular-nums">
                      {ranks[i]}
                    </td>
                    <td className="px-4 py-3 font-medium text-zinc-900">{row.label}</td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums ${isNoScore ? 'text-zinc-400' : toParCls}`}
                    >
                      {toPar}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-zinc-600">
                      {score ?? '—'}
                    </td>
                    <td
                      className={`px-4 py-3 text-right tabular-nums ${
                        row.isFinished
                          ? 'font-semibold text-zinc-900'
                          : row.holesCompleted === totalHoles
                          ? 'text-zinc-600'
                          : 'text-zinc-400'
                      }`}
                    >
                      {thru}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-right text-xs text-zinc-400">Refreshes every 30 s</p>
    </div>
  )
}
