export const BYE_SENTINEL = '__bye__' as const

/**
 * Circle method round-robin scheduler.
 *
 * teamIds: IDs of participating teams. Odd counts are handled by adding a BYE automatically.
 * round:   0-indexed rotation (= count of compatible prior events, derived by caller).
 *
 * Returns ordered pairs. teamBId is null when that team draws a bye.
 * Per architecture §3.1: the bye slot rotates naturally from the circle method — no extra logic needed.
 */
export function circleMethod(
  teamIds: string[],
  round: number,
): Array<{ teamAId: string; teamBId: string | null }> {
  if (teamIds.length === 0) return []
  if (teamIds.length === 1) return [{ teamAId: teamIds[0], teamBId: null }]

  const ids: (string | typeof BYE_SENTINEL)[] = [...teamIds]
  if (ids.length % 2 !== 0) ids.push(BYE_SENTINEL)

  const n = ids.length
  const fixed = ids[0]
  const rotating = ids.slice(1) as (string | typeof BYE_SENTINEL)[]
  const rotLen = rotating.length

  const k = rotLen === 0 ? 0 : ((round % rotLen) + rotLen) % rotLen
  const rotated: (string | typeof BYE_SENTINEL)[] =
    k === 0
      ? [...rotating]
      : [...rotating.slice(rotLen - k), ...rotating.slice(0, rotLen - k)]

  const arrangement = [fixed, ...rotated]
  const result: Array<{ teamAId: string; teamBId: string | null }> = []

  for (let i = 0; i < n / 2; i++) {
    const a = arrangement[i]
    const b = arrangement[n - 1 - i]
    if (a === BYE_SENTINEL) {
      result.push({ teamAId: b as string, teamBId: null })
    } else {
      result.push({ teamAId: a as string, teamBId: b === BYE_SENTINEL ? null : (b as string) })
    }
  }

  return result
}

/** Add `minutes` to a Postgres TIME string (e.g. "16:00:00"). Returns "HH:MM:SS". */
export function addMinutesToTime(timeStr: string, minutes: number): string {
  const parts = timeStr.split(':')
  const h = parseInt(parts[0], 10)
  const m = parseInt(parts[1], 10)
  const total = h * 60 + m + minutes
  const newH = Math.floor(total / 60) % 24
  const newM = total % 60
  return `${String(newH).padStart(2, '0')}:${String(newM).padStart(2, '0')}:00`
}

/** Shallow set equality. */
export function setsEqual<T>(a: Set<T>, b: Set<T>): boolean {
  if (a.size !== b.size) return false
  for (const item of a) {
    if (!b.has(item)) return false
  }
  return true
}
