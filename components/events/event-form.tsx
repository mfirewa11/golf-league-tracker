'use client'

import { useActionState, useState } from 'react'
import Link from 'next/link'
import { createEventAction, updateEventAction } from '@/app/dashboard/leagues/actions'
import { Button } from '@/components/ui/button'

// ─── Types ───────────────────────────────────────────────────────────────────

export interface CourseTee {
  id: string
  name: string
  course_name: string
}

export interface EventDefaultValues {
  event_number?: number
  date?: string
  course_tee_id?: string
  holes_played?: number
  start_hole?: number
  format?: string
  team_size?: number
  team_stroke_basis?: string
  counts_toward_handicap?: boolean
  sub_scoring_rule?: string
  ghost_rule?: string
  ghost_penalty_formula?: string
  ghost_penalty_custom_value?: number
  short_handed_points_rule?: string
  team_no_show_rule?: string
  skins_enabled?: boolean
  skins_buyin_amount?: number
  skins_basis?: string
  skins_tie_rule?: string
  points_scoring_basis?: string
  tee_time_start?: string
  tee_time_interval_minutes?: number
}

interface Props {
  seasonId: string
  leagueId: string
  eventId?: string
  courseTees: CourseTee[]
  defaultValues?: EventDefaultValues
  backHref: string
}

// ─── Shared input styles ─────────────────────────────────────────────────────

const inputClass =
  'w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-zinc-400 focus:outline-none focus:ring-2 focus:ring-zinc-200 disabled:opacity-50'
const labelClass = 'block text-sm font-medium text-zinc-700 mb-1'
const errorClass = 'mt-1 text-xs text-red-500'
const sectionClass = 'border-t border-zinc-100 pt-5 mt-5'
const sectionHeadingClass = 'text-xs font-semibold uppercase tracking-wide text-zinc-400 mb-4'

// ─── Component ───────────────────────────────────────────────────────────────

export default function EventForm({ seasonId, leagueId, eventId, courseTees, defaultValues = {}, backHref }: Props) {
  const isEdit = Boolean(eventId)
  const action = isEdit ? updateEventAction : createEventAction
  const [state, formAction, pending] = useActionState(action, undefined)

  // Local state for conditional field rendering
  const [format, setFormat] = useState(defaultValues.format ?? 'individual_stroke')
  const [holesPlayed, setHolesPlayed] = useState(defaultValues.holes_played ?? 18)
  const [ghostRule, setGhostRule] = useState(defaultValues.ghost_rule ?? 'fixed_penalty')
  const [ghostFormula, setGhostFormula] = useState(defaultValues.ghost_penalty_formula ?? 'double_par')
  const [skinsEnabled, setSkinsEnabled] = useState(defaultValues.skins_enabled ?? false)
  const [countsTowardHandicap, setCountsTowardHandicap] = useState(
    format === 'scramble' ? false : (defaultValues.counts_toward_handicap ?? true)
  )

  const isScramble = format === 'scramble'
  const isTeamStroke = format === 'team_stroke'
  const isFixedPenalty = ghostRule === 'fixed_penalty'
  const isCustomFormula = ghostFormula === 'custom_value'
  const isShortHanded = ghostRule === 'short_handed'
  const isNineHole = holesPlayed === 9

  function handleFormatChange(v: string) {
    setFormat(v)
    if (v === 'scramble') setCountsTowardHandicap(false)
  }

  const fe = state?.fieldErrors ?? {}

  return (
    <form action={formAction} className="space-y-0">
      {/* Hidden fields */}
      <input type="hidden" name="season_id" value={seasonId} />
      {isEdit && <input type="hidden" name="event_id" value={eventId} />}
      {/* Conditionally forced values */}
      <input type="hidden" name="counts_toward_handicap" value={isScramble ? 'false' : String(countsTowardHandicap)} />
      {!isNineHole && <input type="hidden" name="start_hole" value="1" />}

      {state?.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 mb-5">
          {state.error}
        </div>
      )}

      {/* ── Basics ── */}
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="event_number" className={labelClass}>Event #</label>
          <input
            id="event_number"
            name="event_number"
            type="number"
            min={1}
            required
            defaultValue={defaultValues.event_number}
            className={inputClass}
          />
          {fe.event_number && <p className={errorClass}>{fe.event_number[0]}</p>}
        </div>
        <div>
          <label htmlFor="date" className={labelClass}>Date</label>
          <input
            id="date"
            name="date"
            type="date"
            required
            defaultValue={defaultValues.date}
            className={inputClass}
          />
          {fe.date && <p className={errorClass}>{fe.date[0]}</p>}
        </div>
      </div>

      {/* ── Course ── */}
      <div className={sectionClass}>
        <p className={sectionHeadingClass}>Course</p>
        <div>
          <label htmlFor="course_tee_id" className={labelClass}>Course &amp; tee</label>
          {courseTees.length === 0 ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-700">
              No courses yet.{' '}
              <Link href={`/dashboard/leagues/${leagueId}/courses/new`} className="underline">
                Add a course first
              </Link>{' '}
              (Step 3b).
            </div>
          ) : (
            <select
              id="course_tee_id"
              name="course_tee_id"
              required
              defaultValue={defaultValues.course_tee_id}
              className={inputClass}
            >
              <option value="">Select a tee…</option>
              {courseTees.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.course_name} — {t.name}
                </option>
              ))}
            </select>
          )}
          {fe.course_tee_id && <p className={errorClass}>{fe.course_tee_id[0]}</p>}
        </div>

        <div className="grid grid-cols-2 gap-4 mt-4">
          <div>
            <label htmlFor="holes_played" className={labelClass}>Holes played</label>
            <select
              id="holes_played"
              name="holes_played"
              value={String(holesPlayed)}
              onChange={(e) => setHolesPlayed(Number(e.target.value))}
              className={inputClass}
            >
              <option value="18">18</option>
              <option value="9">9</option>
            </select>
          </div>

          {isNineHole && (
            <div>
              <label htmlFor="start_hole" className={labelClass}>Which nine?</label>
              <select
                id="start_hole"
                name="start_hole"
                defaultValue={String(defaultValues.start_hole ?? 1)}
                className={inputClass}
              >
                <option value="1">Front 9 (holes 1–9)</option>
                <option value="10">Back 9 (holes 10–18)</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {/* ── Format ── */}
      <div className={sectionClass}>
        <p className={sectionHeadingClass}>Format</p>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="format" className={labelClass}>Format</label>
            <select
              id="format"
              name="format"
              value={format}
              onChange={(e) => handleFormatChange(e.target.value)}
              className={inputClass}
            >
              <option value="individual_stroke">Individual stroke</option>
              <option value="team_stroke">Team stroke</option>
              <option value="scramble">Scramble</option>
              <option value="best_ball">Best ball</option>
            </select>
          </div>
          <div>
            <label htmlFor="team_size" className={labelClass}>Team size</label>
            <input
              id="team_size"
              name="team_size"
              type="number"
              min={1}
              defaultValue={defaultValues.team_size ?? 1}
              className={inputClass}
            />
          </div>
        </div>

        {isTeamStroke && (
          <div className="mt-4">
            <label htmlFor="team_stroke_basis" className={labelClass}>Team stroke basis</label>
            <select
              id="team_stroke_basis"
              name="team_stroke_basis"
              defaultValue={defaultValues.team_stroke_basis ?? 'combined'}
              className={inputClass}
            >
              <option value="combined">Combined (sum both players' scores)</option>
              <option value="matched">Matched (player vs. player)</option>
            </select>
            <p className="mt-1 text-xs text-zinc-400">
              Matched pairs players by roster order. Combined treats the team's sum as a single score.
            </p>
          </div>
        )}

        {!isTeamStroke && (
          <input type="hidden" name="team_stroke_basis" value={defaultValues.team_stroke_basis ?? 'combined'} />
        )}

        {!isScramble && (
          <div className="mt-4">
            <label htmlFor="counts_toward_handicap" className={labelClass}>Counts toward handicap?</label>
            <select
              id="counts_toward_handicap"
              value={String(countsTowardHandicap)}
              onChange={(e) => setCountsTowardHandicap(e.target.value === 'true')}
              className={inputClass}
            >
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
          </div>
        )}
        {isScramble && (
          <p className="mt-2 text-xs text-zinc-400">
            Scramble events cannot count toward handicap (enforced by the database).
          </p>
        )}
      </div>

      {/* ── Tee times ── */}
      <div className={sectionClass}>
        <p className={sectionHeadingClass}>Tee times</p>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="tee_time_start" className={labelClass}>Start time</label>
            <input
              id="tee_time_start"
              name="tee_time_start"
              type="time"
              required
              defaultValue={defaultValues.tee_time_start}
              className={inputClass}
            />
            {fe.tee_time_start && <p className={errorClass}>{fe.tee_time_start[0]}</p>}
          </div>
          <div>
            <label htmlFor="tee_time_interval_minutes" className={labelClass}>Interval (minutes)</label>
            <input
              id="tee_time_interval_minutes"
              name="tee_time_interval_minutes"
              type="number"
              min={1}
              defaultValue={defaultValues.tee_time_interval_minutes ?? 8}
              className={inputClass}
            />
          </div>
        </div>
      </div>

      {/* ── Scoring ── */}
      <div className={sectionClass}>
        <p className={sectionHeadingClass}>Scoring</p>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="points_scoring_basis" className={labelClass}>Points basis</label>
            <select
              id="points_scoring_basis"
              name="points_scoring_basis"
              defaultValue={defaultValues.points_scoring_basis ?? 'net'}
              className={inputClass}
            >
              <option value="net">Net</option>
              <option value="gross">Gross</option>
            </select>
          </div>
          <div>
            <label htmlFor="sub_scoring_rule" className={labelClass}>Sub scoring rule</label>
            <select
              id="sub_scoring_rule"
              name="sub_scoring_rule"
              defaultValue={defaultValues.sub_scoring_rule ?? 'counts_for_sub'}
              className={inputClass}
            >
              <option value="counts_for_sub">Counts for sub</option>
              <option value="counts_for_absent">Counts for absent player</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 mt-4">
          <div>
            <label htmlFor="team_no_show_rule" className={labelClass}>Team no-show rule</label>
            <select
              id="team_no_show_rule"
              name="team_no_show_rule"
              defaultValue={defaultValues.team_no_show_rule ?? 'forfeit_full_points'}
              className={inputClass}
            >
              <option value="forfeit_full_points">Forfeit full points to opponent</option>
              <option value="voided">Void the pairing</option>
            </select>
          </div>
        </div>
      </div>

      {/* ── Ghost rule ── */}
      <div className={sectionClass}>
        <p className={sectionHeadingClass}>Ghost (missing player) rule</p>
        <div>
          <label htmlFor="ghost_rule" className={labelClass}>Ghost rule</label>
          <select
            id="ghost_rule"
            name="ghost_rule"
            value={ghostRule}
            onChange={(e) => setGhostRule(e.target.value)}
            className={inputClass}
          >
            <option value="fixed_penalty">Fixed penalty score</option>
            <option value="short_handed">Play short-handed</option>
          </select>
        </div>

        {isFixedPenalty && (
          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="ghost_penalty_formula" className={labelClass}>Penalty formula</label>
              <select
                id="ghost_penalty_formula"
                name="ghost_penalty_formula"
                value={ghostFormula}
                onChange={(e) => setGhostFormula(e.target.value)}
                className={inputClass}
              >
                <option value="double_par">Double bogey (par + 2 per hole)</option>
                <option value="net_double_bogey">Net double bogey</option>
                <option value="custom_value">Custom value per hole</option>
              </select>
            </div>
            {isCustomFormula && (
              <div>
                <label htmlFor="ghost_penalty_custom_value" className={labelClass}>
                  Custom strokes per hole
                </label>
                <input
                  id="ghost_penalty_custom_value"
                  name="ghost_penalty_custom_value"
                  type="number"
                  min={1}
                  defaultValue={defaultValues.ghost_penalty_custom_value}
                  className={inputClass}
                />
                {fe.ghost_penalty_custom_value && (
                  <p className={errorClass}>{fe.ghost_penalty_custom_value[0]}</p>
                )}
              </div>
            )}
            {!isCustomFormula && (
              <input type="hidden" name="ghost_penalty_custom_value" value="" />
            )}
          </div>
        )}

        {isShortHanded && (
          <div className="mt-4">
            <label htmlFor="short_handed_points_rule" className={labelClass}>
              Short-handed points rule
            </label>
            <select
              id="short_handed_points_rule"
              name="short_handed_points_rule"
              defaultValue={defaultValues.short_handed_points_rule ?? 'score_stands_no_penalty'}
              className={inputClass}
            >
              <option value="score_stands_no_penalty">Score stands, no penalty</option>
              <option value="forfeit_missing_slot">Forfeit missing player's matchup slot</option>
            </select>
          </div>
        )}

        {!isShortHanded && (
          <input
            type="hidden"
            name="short_handed_points_rule"
            value={defaultValues.short_handed_points_rule ?? 'score_stands_no_penalty'}
          />
        )}
      </div>

      {/* ── Skins ── */}
      <div className={sectionClass}>
        <p className={sectionHeadingClass}>Skins</p>
        <div>
          <label htmlFor="skins_enabled" className={labelClass}>Skins game</label>
          <select
            id="skins_enabled"
            name="skins_enabled"
            value={String(skinsEnabled)}
            onChange={(e) => setSkinsEnabled(e.target.value === 'true')}
            className={inputClass}
          >
            <option value="false">Disabled</option>
            <option value="true">Enabled</option>
          </select>
        </div>

        {skinsEnabled && (
          <div className="mt-4 grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="skins_buyin_amount" className={labelClass}>Buy-in amount ($)</label>
              <input
                id="skins_buyin_amount"
                name="skins_buyin_amount"
                type="number"
                min={0}
                step="0.01"
                defaultValue={defaultValues.skins_buyin_amount}
                className={inputClass}
              />
              {fe.skins_buyin_amount && <p className={errorClass}>{fe.skins_buyin_amount[0]}</p>}
            </div>
            <div>
              <label htmlFor="skins_basis" className={labelClass}>Skins basis</label>
              <select
                id="skins_basis"
                name="skins_basis"
                defaultValue={defaultValues.skins_basis ?? 'both'}
                className={inputClass}
              >
                <option value="gross">Gross only</option>
                <option value="net">Net only</option>
                <option value="both">Both gross and net</option>
                <option value="team">Team (for scramble)</option>
              </select>
              {fe.skins_basis && <p className={errorClass}>{fe.skins_basis[0]}</p>}
            </div>
            <div>
              <label htmlFor="skins_tie_rule" className={labelClass}>Tie rule</label>
              <select
                id="skins_tie_rule"
                name="skins_tie_rule"
                defaultValue={defaultValues.skins_tie_rule ?? 'carry_over'}
                className={inputClass}
              >
                <option value="carry_over">Carry over to next hole</option>
                <option value="void_hole">Void the hole</option>
              </select>
              {fe.skins_tie_rule && <p className={errorClass}>{fe.skins_tie_rule[0]}</p>}
            </div>
          </div>
        )}
      </div>

      {/* ── Submit ── */}
      <div className="flex items-center gap-3 pt-6 mt-2 border-t border-zinc-100">
        <Button type="submit" disabled={pending || courseTees.length === 0}>
          {pending ? (isEdit ? 'Saving…' : 'Creating…') : isEdit ? 'Save event' : 'Create event'}
        </Button>
        <Link href={backHref} className="text-sm text-zinc-500 hover:text-zinc-700 transition-colors">
          Cancel
        </Link>
      </div>
    </form>
  )
}
