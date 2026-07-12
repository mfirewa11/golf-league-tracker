'use client'

import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import { useActionState } from 'react'
import { cn } from '@/lib/utils'
import { submitRoundAction } from '../actions'

// ── Types ────────────────────────────────────────────────────────────────────

export interface GridPlayer {
  rowKey: string          // user_id (individual formats) or event_team_id (scramble)
  label: string
  userId: string | null
  eventTeamId: string | null
}

export interface HoleInfo {
  holeNumber: number
  par: number
}

export interface ExistingScore {
  rowKey: string
  holeNumber: number
  strokes: number
}

interface Props {
  eventId: string
  pairingId: string
  leagueId: string
  seasonId: string
  format: string
  holesPlayed: number
  startHole: number
  holes: HoleInfo[]
  players: GridPlayer[]
  existingScores: ExistingScore[]
  submittedPlayerKeys: string[]
}

type SaveState = 'saved' | 'pending' | 'failed'

interface UndoEntry {
  rowKey: string
  holeNumber: number
  prevValue: number | null
}

// Keyed as `${rowKey}-${holeNumber}`
function cellKey(rowKey: string, holeNumber: number) {
  return `${rowKey}-${holeNumber}`
}

// ── Retry backoff ────────────────────────────────────────────────────────────

const BACKOFF_DELAYS = [2000, 4000, 8000, 16000, 32000]

// ── Component ────────────────────────────────────────────────────────────────

export default function ScorecardGrid({
  eventId,
  pairingId,
  leagueId,
  seasonId,
  format,
  holesPlayed,
  holes,
  players,
  existingScores,
  submittedPlayerKeys,
}: Props) {
  // Pre-load existing scores into state
  const initScores = (): Record<string, number> => {
    const m: Record<string, number> = {}
    for (const s of existingScores) m[cellKey(s.rowKey, s.holeNumber)] = s.strokes
    return m
  }

  const initSaveStates = (): Record<string, SaveState> => {
    const m: Record<string, SaveState> = {}
    for (const s of existingScores) m[cellKey(s.rowKey, s.holeNumber)] = 'saved'
    return m
  }

  const [scores, setScores] = useState<Record<string, number>>(initScores)
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>(initSaveStates)
  const [activeCell, setActiveCell] = useState<{ rowKey: string; holeNumber: number } | null>(null)
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([])
  const [activeSide, setActiveSide] = useState<'front' | 'back'>('front')
  const [showStepper, setShowStepper] = useState(false)
  const [stepperValue, setStepperValue] = useState(11)
  const [submitted, setSubmitted] = useState<Set<string>>(new Set(submittedPlayerKeys))

  // Refs for the retry machinery (avoid stale closures)
  const retryTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const retryAttempts = useRef<Map<string, number>>(new Map())
  // Track which cells were written in THIS session (to allow undo-to-delete)
  const sessionWrites = useRef<Set<string>>(new Set())
  // Mirror of scores for use inside async save callbacks without stale closure
  const scoresRef = useRef<Record<string, number>>(initScores())

  // Keep scoresRef in sync
  useEffect(() => {
    scoresRef.current = scores
  }, [scores])

  // Reconnection: retry failed/pending cells on coming back online
  useEffect(() => {
    function onOnline() {
      setSaveStates((prev) => {
        const failing = Object.entries(prev).filter(([, v]) => v === 'failed' || v === 'pending')
        for (const [key] of failing) {
          const [rowKey, holeStr] = key.split('-')
          const holeNumber = parseInt(holeStr, 10)
          const strokes = scoresRef.current[key]
          if (strokes != null) {
            triggerSave(rowKey, holeNumber, strokes, 0)
          }
        }
        return prev
      })
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Save mechanics ─────────────────────────────────────────────────────────

  const triggerSave = useCallback(
    (rowKey: string, holeNumber: number, strokes: number, attempt: number) => {
      const key = cellKey(rowKey, holeNumber)
      const player = players.find((p) => p.rowKey === rowKey)
      if (!player) return

      // Build request body matching hole_scores write pattern
      const body: Record<string, unknown> = {
        event_id: eventId,
        pairing_id: pairingId,
        hole_number: holeNumber,
        strokes,
      }
      if (player.userId) body.user_id = player.userId
      if (player.eventTeamId) body.event_team_id = player.eventTeamId

      fetch('/api/hole-score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
        .then(async (res) => {
          if (!res.ok) throw new Error('Save failed')
          setSaveStates((prev) => ({ ...prev, [key]: 'saved' }))
          retryAttempts.current.delete(key)
          retryTimers.current.delete(key)
        })
        .catch(() => {
          const nextAttempt = attempt + 1
          if (nextAttempt >= BACKOFF_DELAYS.length) {
            setSaveStates((prev) => ({ ...prev, [key]: 'failed' }))
            return
          }
          const delay = BACKOFF_DELAYS[attempt] ?? 2000
          const timer = setTimeout(() => {
            triggerSave(rowKey, holeNumber, strokes, nextAttempt)
          }, delay)
          retryTimers.current.set(key, timer)
          retryAttempts.current.set(key, nextAttempt)
        })
    },
    [eventId, pairingId, players],
  )

  function startSave(rowKey: string, holeNumber: number, strokes: number) {
    const key = cellKey(rowKey, holeNumber)
    // Cancel any pending retry for this cell
    const existing = retryTimers.current.get(key)
    if (existing) clearTimeout(existing)
    retryTimers.current.delete(key)
    retryAttempts.current.delete(key)

    setSaveStates((prev) => ({ ...prev, [key]: 'pending' }))
    triggerSave(rowKey, holeNumber, strokes, 0)
  }

  function deleteCell(rowKey: string, holeNumber: number) {
    const key = cellKey(rowKey, holeNumber)
    const player = players.find((p) => p.rowKey === rowKey)
    if (!player) return

    const body: Record<string, unknown> = {
      event_id: eventId,
      pairing_id: pairingId,
      hole_number: holeNumber,
    }
    if (player.userId) body.user_id = player.userId
    if (player.eventTeamId) body.event_team_id = player.eventTeamId

    fetch('/api/hole-score', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => {
      // Best-effort delete for undo. If it fails, value reappears on reload.
    })

    setSaveStates((prev) => {
      const n = { ...prev }
      delete n[key]
      return n
    })
  }

  // ── Tap a numpad value ─────────────────────────────────────────────────────

  function tapValue(strokes: number) {
    if (!activeCell) return
    const { rowKey, holeNumber } = activeCell
    const key = cellKey(rowKey, holeNumber)

    // Record in undo stack (prevValue = current value, null if cell was empty)
    const prevValue = scores[key] ?? null
    setUndoStack((prev) => [{ rowKey, holeNumber, prevValue }, ...prev])
    sessionWrites.current.add(key)

    setScores((prev) => ({ ...prev, [key]: strokes }))
    scoresRef.current[key] = strokes
    startSave(rowKey, holeNumber, strokes)
    setShowStepper(false)

    // Auto-advance
    advanceCell(rowKey, holeNumber)
  }

  function advanceCell(rowKey: string, holeNumber: number) {
    const visibleHoles = getVisibleHoles()
    const currentHoleIdx = visibleHoles.findIndex((h) => h.holeNumber === holeNumber)
    const playerIdx = players.findIndex((p) => p.rowKey === rowKey)

    // Next hole for same player
    const nextHole = visibleHoles[currentHoleIdx + 1]
    if (nextHole) {
      setActiveCell({ rowKey, holeNumber: nextHole.holeNumber })
      return
    }

    // Player's row complete on this side — move to next player's first hole
    const nextPlayer = players[playerIdx + 1]
    if (nextPlayer) {
      setActiveCell({ rowKey: nextPlayer.rowKey, holeNumber: visibleHoles[0].holeNumber })
      return
    }

    // All players done on visible side
    setActiveCell(null)
  }

  // ── Undo ───────────────────────────────────────────────────────────────────

  function undo() {
    if (undoStack.length === 0) return
    const [top, ...rest] = undoStack
    setUndoStack(rest)

    const { rowKey, holeNumber, prevValue } = top
    const key = cellKey(rowKey, holeNumber)

    // Cancel any pending retry
    const timer = retryTimers.current.get(key)
    if (timer) clearTimeout(timer)
    retryTimers.current.delete(key)
    retryAttempts.current.delete(key)

    if (prevValue === null) {
      // Cell was empty — clear it and delete from DB if it was written this session
      setScores((prev) => {
        const n = { ...prev }
        delete n[key]
        return n
      })
      scoresRef.current = { ...scoresRef.current }
      delete scoresRef.current[key]

      const wasSaved = saveStates[key] === 'saved'
      if (wasSaved && sessionWrites.current.has(key)) {
        deleteCell(rowKey, holeNumber)
      } else {
        setSaveStates((prev) => {
          const n = { ...prev }
          delete n[key]
          return n
        })
      }
    } else {
      setScores((prev) => ({ ...prev, [key]: prevValue }))
      scoresRef.current[key] = prevValue
      startSave(rowKey, holeNumber, prevValue)
    }
    setActiveCell({ rowKey, holeNumber })
  }

  // ── Grid helpers ───────────────────────────────────────────────────────────

  function getVisibleHoles(): HoleInfo[] {
    if (holesPlayed === 9) return holes
    if (activeSide === 'front') return holes.filter((h) => h.holeNumber <= 9)
    return holes.filter((h) => h.holeNumber >= 10)
  }

  function totals(rowKey: string) {
    const front = holes
      .filter((h) => h.holeNumber <= 9)
      .reduce((sum, h) => sum + (scores[cellKey(rowKey, h.holeNumber)] ?? 0), 0)
    const back = holes
      .filter((h) => h.holeNumber >= 10)
      .reduce((sum, h) => sum + (scores[cellKey(rowKey, h.holeNumber)] ?? 0), 0)
    return { out: front, in: back, total: front + back }
  }

  function allHolesFilled(rowKey: string): boolean {
    return holes.every((h) => scores[cellKey(rowKey, h.holeNumber)] != null)
  }

  const visibleHoles = getVisibleHoles()
  const parByHole = Object.fromEntries(holes.map((h) => [h.holeNumber, h.par]))
  const frontPar = holes.filter((h) => h.holeNumber <= 9).reduce((s, h) => s + h.par, 0)
  const backPar = holes.filter((h) => h.holeNumber >= 10).reduce((s, h) => s + h.par, 0)
  const totalPar = frontPar + backPar

  // ── Cell UI ────────────────────────────────────────────────────────────────

  function SaveIndicator({ ck }: { ck: string }) {
    const state = saveStates[ck]
    if (!state || state === 'saved') return null
    if (state === 'pending')
      return <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-amber-400" title="Saving…" />
    return <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-red-500" title="Save failed — tap to retry" />
  }

  // ── Numpad ────────────────────────────────────────────────────────────────

  function Numpad() {
    if (!activeCell) return null

    if (showStepper) {
      return (
        <div className="fixed inset-x-0 bottom-0 z-40 bg-white border-t border-zinc-200 p-4 safe-pb">
          <div className="max-w-sm mx-auto space-y-3">
            <p className="text-sm text-center text-zinc-500">Enter strokes (11–20)</p>
            <div className="flex items-center justify-center gap-6">
              <button
                className="size-12 rounded-full border border-zinc-200 text-xl font-medium text-zinc-700 active:bg-zinc-100"
                onClick={() => setStepperValue((v) => Math.max(11, v - 1))}
              >
                −
              </button>
              <span className="text-3xl font-semibold w-12 text-center tabular-nums">
                {stepperValue}
              </span>
              <button
                className="size-12 rounded-full border border-zinc-200 text-xl font-medium text-zinc-700 active:bg-zinc-100"
                onClick={() => setStepperValue((v) => Math.min(20, v + 1))}
              >
                +
              </button>
            </div>
            <div className="flex gap-3">
              <button
                className="flex-1 h-11 rounded-lg border border-zinc-200 text-sm text-zinc-500 active:bg-zinc-50"
                onClick={() => setShowStepper(false)}
              >
                Cancel
              </button>
              <button
                className="flex-1 h-11 rounded-lg bg-zinc-900 text-sm font-medium text-white active:bg-zinc-700"
                onClick={() => tapValue(stepperValue)}
              >
                Confirm {stepperValue}
              </button>
            </div>
          </div>
        </div>
      )
    }

    const buttons = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

    return (
      <div className="fixed inset-x-0 bottom-0 z-40 bg-white border-t border-zinc-200 safe-pb">
        <div className="max-w-sm mx-auto p-3">
          <div className="grid grid-cols-4 gap-2">
            {buttons.map((n) => (
              <button
                key={n}
                className="h-12 rounded-lg bg-zinc-100 text-base font-medium text-zinc-800 active:bg-zinc-200 select-none"
                onClick={() => tapValue(n)}
              >
                {n}
              </button>
            ))}
            <button
              className="h-12 rounded-lg bg-zinc-100 text-sm font-medium text-zinc-500 active:bg-zinc-200 select-none"
              onClick={() => {
                setStepperValue(11)
                setShowStepper(true)
              }}
            >
              11+
            </button>
          </div>

          <div className="mt-2 flex items-center justify-between">
            {undoStack.length > 0 ? (
              <button
                className="flex items-center gap-1.5 h-9 px-3 rounded-lg text-sm text-zinc-500 hover:bg-zinc-50 active:bg-zinc-100"
                onClick={undo}
                aria-label="Undo last entry"
              >
                <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} className="size-4">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M7 9L4 6m0 0l3-3M4 6h9a4 4 0 010 8h-1" />
                </svg>
                Undo
              </button>
            ) : (
              <div />
            )}
            <button
              className="h-9 px-3 rounded-lg text-sm text-zinc-400 hover:bg-zinc-50 active:bg-zinc-100"
              onClick={() => setActiveCell(null)}
            >
              Done
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── Manual retry for failed cells ─────────────────────────────────────────

  function retryFailed(rowKey: string, holeNumber: number) {
    const key = cellKey(rowKey, holeNumber)
    const strokes = scores[key]
    if (strokes == null) return
    startSave(rowKey, holeNumber, strokes)
  }

  // ── Submit round ──────────────────────────────────────────────────────────

  // One submit form per player (using useActionState on each would be complex;
  // instead we use a simple server action call per row).
  function SubmitButton({ player }: { player: GridPlayer }) {
    const isSubmitted = submitted.has(player.rowKey)
    const canSubmit = allHolesFilled(player.rowKey)

    const [state, formAction] = useActionState(submitRoundAction, undefined)

    if (isSubmitted) {
      return (
        <span className="text-xs font-medium text-green-600 px-2 py-1 rounded bg-green-50">
          Submitted ✓
        </span>
      )
    }

    return (
      <form
        action={formAction}
        onSubmit={() => {
          // Optimistically mark as submitted in local state
          setSubmitted((prev) => new Set([...prev, player.rowKey]))
        }}
      >
        <input type="hidden" name="event_id" value={eventId} />
        <input type="hidden" name="pairing_id" value={pairingId} />
        <input type="hidden" name="league_id" value={leagueId} />
        <input type="hidden" name="season_id" value={seasonId} />
        {player.userId ? (
          <input type="hidden" name="user_id" value={player.userId} />
        ) : (
          <input type="hidden" name="event_team_id" value={player.eventTeamId!} />
        )}
        {state?.error && (
          <p className="text-xs text-red-500 mb-1">{state.error}</p>
        )}
        <button
          type="submit"
          disabled={!canSubmit}
          className="text-xs font-medium px-2 py-1 rounded bg-zinc-900 text-white disabled:opacity-30 disabled:cursor-not-allowed active:bg-zinc-700"
        >
          Submit round
        </button>
      </form>
    )
  }

  // ── Render ────────────────────────────────────────────────────────────────

  const hasActiveNumpad = activeCell !== null

  return (
    <div className={cn('pb-52', !hasActiveNumpad && 'pb-6')}>
      {/* Front/back toggle for 18-hole events */}
      {holesPlayed === 18 && (
        <div className="flex items-center gap-2 mb-4">
          <button
            onClick={() => setActiveSide('front')}
            className={cn(
              'h-8 px-3 rounded-lg text-sm font-medium transition-colors',
              activeSide === 'front'
                ? 'bg-zinc-900 text-white'
                : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200',
            )}
          >
            Front 9
          </button>
          <button
            onClick={() => setActiveSide('back')}
            className={cn(
              'h-8 px-3 rounded-lg text-sm font-medium transition-colors',
              activeSide === 'back'
                ? 'bg-zinc-900 text-white'
                : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200',
            )}
          >
            Back 9
          </button>
        </div>
      )}

      {/* Scorecard table — scrollable horizontally on small screens */}
      <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
        <table className="w-full text-sm border-collapse">
          <thead>
            {/* Hole numbers */}
            <tr className="border-b border-zinc-100 bg-zinc-50">
              <th className="px-3 py-2 text-left font-medium text-zinc-500 text-xs min-w-[120px]">
                Player
              </th>
              {visibleHoles.map((h) => (
                <th
                  key={h.holeNumber}
                  className="w-10 px-1 py-2 text-center font-medium text-zinc-500 text-xs tabular-nums"
                >
                  {h.holeNumber}
                </th>
              ))}
              {/* Totals header */}
              {holesPlayed === 18 ? (
                <>
                  <th className="w-12 px-1 py-2 text-center font-medium text-zinc-400 text-xs">
                    {activeSide === 'front' ? 'OUT' : 'IN'}
                  </th>
                  <th className="w-12 px-1 py-2 text-center font-medium text-zinc-400 text-xs">
                    TOT
                  </th>
                </>
              ) : (
                <th className="w-12 px-1 py-2 text-center font-medium text-zinc-400 text-xs">
                  TOT
                </th>
              )}
              <th className="px-3 py-2" />
            </tr>
            {/* Par row */}
            <tr className="border-b border-zinc-100">
              <td className="px-3 py-1.5 text-xs text-zinc-400 font-medium">Par</td>
              {visibleHoles.map((h) => (
                <td key={h.holeNumber} className="px-1 py-1.5 text-center text-xs text-zinc-400 tabular-nums">
                  {h.par}
                </td>
              ))}
              {holesPlayed === 18 ? (
                <>
                  <td className="px-1 py-1.5 text-center text-xs text-zinc-400 tabular-nums">
                    {activeSide === 'front' ? frontPar : backPar}
                  </td>
                  <td className="px-1 py-1.5 text-center text-xs text-zinc-400 tabular-nums">
                    {totalPar}
                  </td>
                </>
              ) : (
                <td className="px-1 py-1.5 text-center text-xs text-zinc-400 tabular-nums">
                  {totalPar}
                </td>
              )}
              <td />
            </tr>
          </thead>
          <tbody>
            {players.map((player, pi) => {
              const tot = totals(player.rowKey)
              const sideTotal = activeSide === 'front' ? tot.out : tot.in

              return (
                <tr
                  key={player.rowKey}
                  className={cn(
                    'border-b border-zinc-100 last:border-0',
                    pi % 2 === 1 && 'bg-zinc-50/50',
                  )}
                >
                  {/* Player name */}
                  <td className="px-3 py-2">
                    <span className="text-xs font-medium text-zinc-700 block truncate max-w-[110px]">
                      {player.label}
                    </span>
                    {submitted.has(player.rowKey) && (
                      <span className="text-[10px] text-green-600">✓ submitted</span>
                    )}
                  </td>

                  {/* Score cells */}
                  {visibleHoles.map((h) => {
                    const ck = cellKey(player.rowKey, h.holeNumber)
                    const strokes = scores[ck]
                    const isActive =
                      activeCell?.rowKey === player.rowKey &&
                      activeCell?.holeNumber === h.holeNumber
                    const st = saveStates[ck]
                    const isFailed = st === 'failed'
                    const scoreVsPar = strokes != null ? strokes - (parByHole[h.holeNumber] ?? 0) : null

                    return (
                      <td key={h.holeNumber} className="px-0.5 py-1">
                        <button
                          onClick={() => {
                            if (isFailed) {
                              retryFailed(player.rowKey, h.holeNumber)
                            } else {
                              setActiveCell({ rowKey: player.rowKey, holeNumber: h.holeNumber })
                              setShowStepper(false)
                            }
                          }}
                          className={cn(
                            'relative w-9 h-9 rounded-md text-sm font-medium tabular-nums transition-colors select-none',
                            isActive && 'ring-2 ring-zinc-900 ring-offset-1',
                            !isActive && strokes == null && 'bg-zinc-100 text-zinc-300',
                            strokes != null && !isFailed && scoreVsPar != null && (
                              scoreVsPar <= -2 ? 'bg-blue-100 text-blue-700' :
                              scoreVsPar === -1 ? 'bg-green-100 text-green-700' :
                              scoreVsPar === 0 ? 'bg-white text-zinc-700 border border-zinc-200' :
                              scoreVsPar === 1 ? 'bg-amber-50 text-amber-700' :
                              'bg-red-50 text-red-700'
                            ),
                            isFailed && 'bg-red-100 text-red-600',
                          )}
                          aria-label={`Hole ${h.holeNumber}${strokes != null ? `, ${strokes} strokes` : ', not entered'}`}
                        >
                          {strokes ?? '·'}
                          <SaveIndicator ck={ck} />
                        </button>
                      </td>
                    )
                  })}

                  {/* Totals */}
                  {holesPlayed === 18 ? (
                    <>
                      <td className="px-1 py-2 text-center text-xs text-zinc-500 tabular-nums font-medium">
                        {sideTotal > 0 ? sideTotal : '—'}
                      </td>
                      <td className="px-1 py-2 text-center text-xs text-zinc-700 tabular-nums font-semibold">
                        {tot.total > 0 ? tot.total : '—'}
                      </td>
                    </>
                  ) : (
                    <td className="px-1 py-2 text-center text-xs text-zinc-700 tabular-nums font-semibold">
                      {tot.total > 0 ? tot.total : '—'}
                    </td>
                  )}

                  {/* Submit button */}
                  <td className="px-3 py-2 text-right whitespace-nowrap">
                    <SubmitButton player={player} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Legend */}
      <div className="mt-3 flex flex-wrap gap-3 text-xs text-zinc-400">
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded-sm bg-blue-100" /> Eagle or better
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded-sm bg-green-100" /> Birdie
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded-sm border border-zinc-200" /> Par
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded-sm bg-amber-50" /> Bogey
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block size-3 rounded-sm bg-red-50" /> Double+
        </span>
      </div>

      {/* Numpad overlay */}
      <Numpad />
    </div>
  )
}
