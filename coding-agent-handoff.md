# Coding Agent Handoff — Golf League App (v1)

You are building v1 of a free, multi-tenant golf league management web
app. Two companion documents define the design in full:

- `architecture.md` — the narrative architecture: why each decision
  was made, the system diagram, the full data model, and the core
  algorithms in prose.
- `technical-reference.md` — the copy-paste-ready schema (real
  Postgres DDL), an RLS policy pattern, a consolidated table of every
  literal config value/magic number, and algorithm pseudocode.

**Read both fully before writing any code.** The architecture has
already been through five design phases (core mechanic, UI mockups,
architecture, scenario pressure-testing, and a dedicated risk pass)
plus real competitor screenshots used as ground truth. Settled
decisions in those documents are not open for re-litigation — see the
hard rules below.

---

## Confirmed stack (not a suggestion)

**Next.js (App Router) + Supabase (Postgres, Auth, Storage) + Resend
(transactional email for invites).** Scaffold the project with this
stack exactly — these were open questions in earlier drafts of
`architecture.md` but are now settled. Do not propose or substitute
an alternative stack or provider.

**No Supabase project exists yet — use a cloud project, not local
Docker dev (confirmed).** Local dev via `supabase start` is the better
choice for a team or CI pipeline needing fast disposable resets; for a
solo build on Windows it adds real friction (Docker Desktop needs
WSL2 configured and running, uses meaningful system resources, and is
one more thing that can break). A cloud project needs no install, the
free tier is sufficient at this scale, and schema changes still apply
cleanly via the Supabase SQL editor or CLI against it. Create the
cloud project as part of scaffolding; obtaining its connection
string/keys is part of that setup, not a precondition assumed to
already be satisfied. Required environment variables, all in
`.env.local` (never committed):
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` — server-side only, never sent to the
  client; needed for anything that must deliberately bypass RLS
- `RESEND_API_KEY`

**Package manager: npm (confirmed).** pnpm is the more
storage/speed-efficient choice and would have been a reasonable pick,
but it requires an extra install for a benefit that doesn't matter at
this project's scale. npm ships with Node already and is what every
shadcn/ui and Next.js doc assumes by default — lowest friction wins,
consistent with this project's overall bias.

**UI component library: no preference — this is delegated to you.**
Choose whatever you judge best (Tailwind + shadcn/ui is a reasonable
default for this kind of data-dense, form-heavy app, but it's not
mandated). Document whichever choice is made somewhere visible (e.g.
the README) once decided, so it doesn't need re-deciding on a future
session — the point of delegating it is to avoid blocking on a
preference that doesn't exist, not to leave it perpetually undecided.

**Deployment target: Vercel (frontend) + Supabase (backend), both
free tier.** Not stated explicitly in an earlier draft, but it's the
natural pairing for this stack and consistent with the project's
"free to operate" constraint — Vercel's free tier covers a Next.js
app at this scale without issue. Confirmed as the target, not an open
question.

**App name: still a placeholder, now resolved to a concrete
provisional value.** No real name has been chosen yet (confirmed:
decide later). The invite email template (`technical-reference.md`
§4) uses **`YourLeagueApp`** — a real, grep-able string, not the
literal bracketed `[App Name]` text an earlier draft used, which
risked actually shipping in a real email. When a real name is chosen,
search for the exact string `YourLeagueApp` and replace it — don't
search for brackets, there aren't any anymore.

---

## Hard rules (non-negotiable, easy to silently violate under coding pressure)

1. **OCR scorecard scanning is NOT in scope for v1.** Do not build a
   camera/photo-upload score entry flow. The `scorecard_scans` table
   and `ocr_confidence`/`was_corrected` columns exist in the schema
   for forward-compatibility only — leave them unused (null), do not
   build UI or logic around them.
2. **Manual entry is the only v1 score entry path**, and it must
   follow the exact interaction model in `architecture.md` §3.6: one
   player's row filled at a time (not one hole for the whole group at
   once), tap-to-select numbers 1–10, immediate per-tap autosave
   (no buffered "save" step), tap-any-cell to edit or jump ahead, a
   session-local undo stack (hidden, not disabled, when empty), and a
   separate page-level back button that never needs a confirmation
   dialog because of autosave.
3. **Multi-tenant isolation is enforced via Postgres Row-Level
   Security**, not application-layer `WHERE league_id = ?` filtering
   alone. Every league-scoped table needs an RLS policy before it is
   considered done — see `technical-reference.md` §2 for the pattern.
4. **Conflicting score sources are never silently overwritten.** If a
   second source attempts to write a value for an already-confirmed
   `hole_scores` cell, create a `score_conflicts` row and exclude that
   hole from standings/leaderboards until an admin resolves it.
5. **No "are you sure?" confirmation dialogs anywhere autosave already
   makes the answer "nothing is lost."** This applies to exiting the
   score entry screen and should be treated as a general principle
   for any future screen with reliable autosave.
6. **Save-state must be tracked per cell** (saved / pending / failed)
   with visible UI feedback and automatic retry — never fire-and-
   forget the autosave network call. This is the single highest-
   severity risk identified in the design's risk pass (poor cell
   signal at a golf course is the normal operating environment, not
   an edge case).
7. **All literal config values come from `technical-reference.md` §3**
   — the ESC table, the 113/0.96/best-8-of-20 handicap constants, the
   3-round eligibility threshold, the default points formula, etc.
   Do not approximate or re-derive any of these.
8. **No real payment processing.** Treasury/skins money is bookkeeping
   only (`ledger_entries`) — never integrate a payment processor or
   handle real financial transactions.
9. **No native mobile app, no push notifications, no SMS.** Web only,
   mobile-responsive. Email is the only outbound notification channel
   if/when notifications are built (not required for v1).
10. **No external course-rating API integration.** Course/tee/par/
    rating data is entered manually by admins.
11. **`skins_basis` and `points_scoring_basis` are separate fields.**
    Do not derive points-engine scoring basis from `skins_basis` — a
    league can run net points with gross-only skins, or any other
    combination. See `technical-reference.md` §3 for valid values.
12. **Course Handicap ≠ Handicap Index.** Always convert via
    `ROUND(Handicap Index × Slope / 113)` before applying the ESC
    table — do not apply ESC capping using the raw index.
13. **Public (unauthenticated) read access goes through the
    `SECURITY DEFINER` functions in `technical-reference.md` §2**, not
    a relaxed RLS policy on base tables. These functions never return
    `email` or `phone`, regardless of `roster_contact_visibility` —
    that setting only governs member-to-member visibility.
14. **`hole_scores` has no unique constraint on
    `(event_id, hole_number, user_id)` — this is deliberate**, to
    allow two candidate rows to coexist while a `score_conflicts` row
    is open. Do not add one.
15. **Net score (for net skins and net points) requires
    `course_holes.stroke_index`**, not just par. Use the literal
    stroke-allocation function in `technical-reference.md` §5 — do
    not approximate net score as "gross minus a flat handicap divided
    evenly."
16. **Ghost-assigned scores are flagged via `hole_scores.is_ghost`,
    not detected via a join.** The skins engine must filter on this
    flag directly.
17. **`ghost_rule = 'short_handed'` writes no placeholder score at
    all.** It only affects points, per `short_handed_points_rule`, and
    only for the missing player's own matchup slot — never the whole
    team. Do not conflate with `team_no_show_rule`, which is a
    different setting for a different scenario (the whole team
    absent, not one player).
18. **`sub_scoring_rule` only ever affects which user's
    `handicap_history` gets the round** — never team/season points
    eligibility, which is always based on whatever score was actually
    posted. See the `attributeSubRound` pseudocode in
    `technical-reference.md` §5.
19. **9-hole differentials use the simplified combining procedure** in
    `architecture.md` §3.2 / `technical-reference.md` §5 — an
    unmatched 9-hole differential stays pending, it is never inserted
    alone or estimated. Do not implement full WHS 9-hole estimation
    logic; it was explicitly deferred.
20. **`best_ball` team hole score = `min()` of present players'
    individual scores** (gross or net, per `points_scoring_basis`).
    Unlike scramble, each player's own score still independently feeds
    their own `handicap_history`.
21. **Tee times are generated from `events.tee_time_start` +
    `events.tee_time_interval_minutes`**, set by the admin per event —
    the round-robin scheduler only assigns which teams occupy which
    slot index, it never invents the clock times itself.
22. **Score entry authorization is `leagues.score_entry_permission`**
    (`admins_only` or `group_members_and_admins`) — check this and the
    requesting user's `event_team_members` membership before allowing
    a `hole_scores` write. Do not hardcode "admin only" — an earlier
    draft of the docs said this inconsistently in different places;
    this is now the single source of truth.

    **This cannot be enforced by RLS alone** — the `hole_scores` RLS
    policy only checks league membership, not the finer-grained
    `score_entry_permission` setting or specific-pairing membership.
    **Write one shared authorization function** (e.g.
    `assertCanEnterScores(userId, eventId)`) that does both checks, and
    require every Route Handler that writes to `hole_scores` to call
    it — do not inline this check separately in each endpoint. A
    second or third score-entry endpoint (e.g. a future bulk-import or
    admin-correction path) silently omitting this check is exactly the
    failure mode this rule exists to prevent.
23. **Credentials live in Supabase Auth (`auth.users`), never in
    `public.users`.** `public.users.id` must equal the corresponding
    `auth.uid()`, populated by the `handle_new_auth_user` trigger —
    never generate a separate id or hand-roll password storage.
24. **`leagues.settings` (JSONB) is not read by any v1 logic.** Rule
    defaults (`sub_scoring_rule`, `ghost_rule`, `team_no_show_rule`,
    etc.) come from the column-level `DEFAULT` on `events`, full stop.
    "League default" in the UI is a form-prefill convenience (copy
    from the prior event in the same season) — do not build a
    league-settings lookup/inheritance chain; it does not exist in
    this design.
25. **9-hole pending differentials live in
    `pending_nine_hole_differentials`**, not in application memory or
    an ad-hoc field. The table's `UNIQUE (league_id, user_id)`
    constraint is what enforces "at most one pending at a time" — rely
    on that constraint rather than re-checking it in application code.
26. **The `public_league_standings`/`public_league_roster` functions
    in `technical-reference.md` §2 are sketches, not finished code.**
    The placeholder `0::NUMERIC, 0` must be replaced with a real query
    using the points engine from `architecture.md` §3.3 — implement
    this during build step 11, not by shipping the placeholder as-is.
27. **Add the starter indexes in `technical-reference.md` §1** during
    the schema step (build step 1) — they're not required for
    correctness but are cheap to add now versus painful to add after
    data exists.
28. **Courses are a "portfolio" model — owner-write, participant-
    read.** `courses.created_by` is `NOT NULL`; only the creator can
    edit/delete a course, ever. Other league members get read-only
    access via the RLS policy in `technical-reference.md` §2, scoped
    to courses actually used by an event in a league they belong to.
    Do not build any "shared editable course" concept — that
    ambiguity was explicitly resolved against.
29. **A future searchable/curated course catalog is confirmed as a
    real future goal, not built in v1.** Don't build it now, but don't
    architect courses in a way that would require a migration to add
    it later either — "importing" from a future catalog must mean
    creating a new owned `courses` row, never linking to a shared one.
30. **League invites always carry a `token`** (the shareable
    link/code); `invited_email` is optional per-invite, not a global
    league setting — an admin can send a pure link for one invite and
    an emailed invite for another, within the same league.
31. **Score conflict resolution must set
    `score_conflicts.winning_hole_score_id`** (constrained to equal
    one of the two source rows) **and flip the losing
    `hole_scores.is_superseded` to `true`.** Never delete either
    `hole_scores` row — the audit trail is the point. Every scoring
    query (leaderboard, points, skins, handicap) must filter out rows
    where `is_superseded = true`, the same way they already filter out
    `is_ghost` where relevant.
32. **`net_double_bogey` uses the literal formula in
    `technical-reference.md` §5** — `(par + 2) -
    strokesReceivedOnHole(...)` — not an approximation.
33. **Round-robin rotation state is derived by querying
    `event_pairings` history every time a new event's pairings are
    generated — there is no separate rotation-state table.** The
    history query must filter to events matching the current event's
    format, team_size, and active season-team roster; mismatched
    events (e.g. a scramble week) are simply absent from the query
    results, not specially excluded.
34. **`events.start_hole` resolves which nine is in play for a 9-hole
    event** (`1` = front, `10` = back) on an 18-hole tee.
    `hole_scores.hole_number` always stores the real course hole
    number (1–18) — never remap it to a relative 1–9 index.
    `course_tees` has separate `front9_*`/`back9_*` ratings (genuinely
    different numbers in real golf, not half the 18-hole rating) —
    use `ratingForEvent` (`technical-reference.md` §5) to pick the
    correct one, never the 18-hole `course_rating`/`slope_rating` for
    a 9-hole event on an 18-hole tee.
35. **OUT/IN/TOTAL only applies to 18-hole events.** A 9-hole event's
    manual entry screen shows one 9-hole grid with a single TOTAL —
    do not show an empty/zero "IN" column for a round that only ever
    plays one nine.
36. **The conditionally-required fields on `events` are enforced by
    real `CHECK` constraints** (`technical-reference.md` §1) — e.g.
    `ghost_penalty_formula` must be set whenever `ghost_rule =
    'fixed_penalty'`, `skins_basis`/`skins_tie_rule`/
    `skins_buyin_amount` must all be set whenever `skins_enabled =
    true`. Do not rely on app-layer validation alone for these — the
    database will reject an insert/update that violates them, by
    design.
37. **`holesInPlay` ranges are inclusive of both endpoints.** An
    earlier version of the pseudocode had an off-by-one (would silently
    drop hole 18, or the 9th hole of a 9-hole event). Whatever range
    construct your language uses, verify it includes the end value —
    do not copy `range(1, 18)` literally if your language's `range` is
    exclusive of the upper bound.
38. **`public_league_roster` takes an explicit `p_season_id`
    parameter — never infer "current season."** And critically: the
    season filter must be applied *inside* the subquery that produces
    one row per user, not as a same-level join condition after an
    unscoped join — the latter looks like a fix but doesn't actually
    prevent the duplicate-row bug it's meant to fix. Use the subquery
    pattern in `technical-reference.md` §2 exactly.
39. **`skins_results` has `UNIQUE (event_id, hole_number, basis)`.**
    Recalculating skins after a late score correction must be an
    `INSERT ... ON CONFLICT ... DO UPDATE` (upsert) against this
    constraint, never a plain insert — see the `recordSkinWin`/
    `applyTieRule` pseudocode in `technical-reference.md` §5.
40. **Every scoring query must filter `is_superseded = false`, not
    just `is_ghost = false`.** This was already implied by hard rule
    31 but had not actually been applied in the skins pseudocode
    itself — fixed in `allScoresForHole`. Check any other
    score-reading query you write against both flags, not just one.
41. **`league_memberships.league_handicap_index` is synced via the
    Postgres trigger in `technical-reference.md` §1
    (`on_handicap_history_change`), not an app-layer update call after
    running the handicap engine.** Implement the trigger as part of
    build step 7 (handicap engine), not as an afterthought. The
    trigger must skip updating `league_handicap_index` whenever
    `handicap_status = 'admin_assigned'` — never let a new round
    silently overwrite an active admin override.
42. **Admin override set/clear is two explicit SQL statements, not a
    single update.** Setting an override copies the value directly
    into `league_handicap_index` (so every consumer can keep reading
    that one column, no branching on `handicap_status` required
    anywhere else in the codebase). Clearing an override must flip
    `handicap_status` away from `'admin_assigned'` *before* calling
    `recompute_league_handicap` — calling them in the other order
    means the function sees `'admin_assigned'` and skips the update,
    leaving the override value in place despite having "cleared" it.
43. **The leaderboard's finished/in-progress state is exactly: does a
    `round_submissions` row exist for this player/team in this event —
    nothing else.** Do not treat "all 18 holes have `hole_scores`
    rows" as equivalent to "finished" — a player can have every hole
    entered and still correctly show as "in progress" until "Submit
    round" is actually tapped.
44. **Invite emails go through Resend, never Supabase's built-in
    emailer.** This is a deliberate choice (the free-tier 3/hour cap
    on Supabase's emailer was a real concern, not a style preference)
    — send via the Resend API from a Route Handler whenever
    `league_invites.invited_email IS NOT NULL`. This is independent
    of Supabase Auth's own magic-link emails, which Supabase continues
    to send internally regardless — do not attempt to route those
    through Resend too; only invite emails are in scope for this rule.
45. **Scores above 10 are real, built-in v1 functionality, not a
    deferred edge case.** The numpad needs an 11th "11+" button
    opening a bounded 11–20 stepper, same autosave-per-confirm
    behavior as the rest of the grid. An earlier draft framed this as
    "not built in v1" — that framing was itself the bug.
46. **`events` has `CHECK (holes_played = 9 OR start_hole = 1)`.** An
    18-hole event can never be saved with `start_hole = 10` — don't
    rely on the UI alone to prevent that combination.
47. **Autosave retry uses exponential backoff: 2s/4s/8s/16s/32s, max 5
    attempts**, then a persistent `failed` state requiring a manual
    retry tap (which resets the backoff sequence). `pending` retries
    automatically; `failed` does not — these need visually distinct
    states, not just two words in a status field nobody designed for.
48. **Leaderboard polling interval is 30 seconds.** Use this exact
    value, not an arbitrary "frequent enough" number — it's been
    chosen deliberately to balance perceived liveness against
    free-tier hosting cost.
49. **`team_stroke` requires `events.team_stroke_basis`** —
    `'combined'` (sum both teams' present players' scores per hole,
    compare sums) or `'matched'` (pair players by `event_team_members`
    creation order, award points per individual matchup, sum into the
    team total). This was the one algorithm genuinely missing from an
    otherwise fully-specified design — see `technical-reference.md`
    §5 `computeTeamStrokePairing` for the literal implementation of
    both modes. Do not invent a third interpretation.
50. **This is a greenfield build — confirmed, no existing code.**
    Build step 1 means scaffolding the Next.js project from nothing,
    not modifying an existing codebase.
51. **Component library: Tailwind + shadcn/ui, confirmed.** Delegated
    in an earlier round and now settled — don't re-ask or reconsider.
52. **Scramble score entry reuses the individual-entry grid component
    from hard rule 2 — it is not a separate component.** Feed it
    exactly one row (the team) instead of one row per player; writes
    go to `hole_scores.event_team_id` instead of `user_id`. Show team
    member names (e.g. "Mark & Dave") as static header context above
    the grid for orientation — they have no other role in entry, since
    the score belongs to the team, not to any individual.
53. **Resolving a `score_conflicts` entry must recompute
    `handicap_history` for the affected user+event when one already
    exists** (`technical-reference.md` §5 `resolveScoreConflict`), via
    an `ON CONFLICT (league_id, user_id, event_id) DO UPDATE` upsert.
    Staleness is NOT accepted in v1 — an earlier draft floated that as
    an option; the actual decision is to recompute. The
    `on_handicap_history_change` trigger then resyncs
    `league_handicap_index` automatically as a side effect of the
    `UPDATE`, not as a separate step this function needs to handle.
54. **Use `YourLeagueApp` as the literal provisional app name** in the
    invite email template and anywhere else a name is needed before a
    real one is chosen — not the bracketed `[App Name]` placeholder
    text from an earlier draft, which could have shipped literally in
    a real email.
55. **Every scoring engine (`best_ball`, `team_stroke`, skins) must
    build its per-hole score list from the shared `liveScoreRows`
    helper** (`technical-reference.md` §5), which filters both
    `is_ghost = false` and `is_superseded = false`. Do not re-implement
    this filter inline per engine — that duplication is exactly how an
    earlier draft ended up with the filter spelled out for skins but
    only implied (not actually written) for `best_ball`.
56. **`team_stroke`'s `'matched'` mode must apply
    `short_handed_points_rule` to any unmatched player when the two
    teams have unequal present-player counts** — never a naive `zip()`
    that silently truncates and drops that player's holes from scoring
    entirely. See `technical-reference.md` §5
    `computeTeamStrokePairing` for the literal handling. This is the
    same setting already used for the general short-handed case
    elsewhere — do not invent a second, separate rule for this
    specific code path.
57. **Skins carry-over payout uses `skins_results.carry_over_count`**,
    computed as a running total while holes are processed sequentially
    — never a backward walk counting consecutive prior
    `carried_over = true` rows at payout time. Payout =
    `skins_buyin_amount * (carry_over_count + 1)`. `'void_hole'` does
    **not** increment this count — voiding loses that hole's pot
    entirely, it does not roll it forward; only `'carry_over'` does.
58. **`season_team_members.season_id` is denormalized and
    trigger-populated — never set it directly in application code.**
    The `sync_season_team_member_season_id` trigger
    (`technical-reference.md` §1) keeps it correct; the
    `UNIQUE (season_id, user_id)` constraint built on top of it is
    what actually prevents a player being on two teams in the same
    season. Inserting/updating this table without going through the
    trigger (e.g. a raw bulk insert that bypasses triggers) would
    silently break the constraint's correctness.
59. **`event_pairings.team_b_id = NULL` means a bye, for every format**
    — not specifically "non-head-to-head," since every format
    (including `individual_stroke`, where a single player is a
    `team_size = 1` team) is head-to-head. A bye still plays their
    round normally (handicap accrues as usual) but receives no points
    either way for that event. The bye slot rotates naturally as a
    consequence of the existing circle-method algorithm — no separate
    "rotate the bye" logic needs to be written.
60. **`score_conflicts` has the same `CHECK (user_id IS NOT NULL OR
    event_team_id IS NOT NULL)` constraint as `hole_scores`** — both
    track the same individual-or-team discrimination, and this was
    previously inconsistent between the two tables.
61. **Cloud Supabase project (not local Docker dev) and npm (not pnpm
    or yarn) — both confirmed.** Don't re-ask either; the reasoning is
    above in the Confirmed Stack section.
62. **For `best_ball` and `team_stroke`, write BOTH `user_id` AND
    `event_team_id` to every `hole_scores` row.** The full write-
    pattern matrix is in `architecture.md` §2 and
    `technical-reference.md` §3. Only `individual_stroke` sets just
    `user_id`; only `scramble` sets just `event_team_id`; the two
    team-but-individual-ball formats set both. The scoring engines
    filter on `event_team_id` — if that column is null for a
    `best_ball`/`team_stroke` row, those filters silently return
    empty lists.
63. **When a team wins a skin (`skins_basis = 'team'`), write one
    `ledger_entries` row per team member** for the payout split
    equally among them (`FLOOR(totalPayout / memberCount * 100) / 100`
    per member, rounding down to the nearest cent — the fractional
    remainder is simply not recorded in informal treasury tracking).
    `ledger_entries.user_id` stays NOT NULL because the split
    distributes to individual users. Do not write a single
    team-level row; the schema doesn't accommodate one.
64. **`round_submissions` write pattern is `user_id`-only for
    individual-ball formats, `event_team_id`-only for scramble —
    never both at once, unlike `hole_scores`.** For `best_ball` and
    `team_stroke`, each player gets their own submission row keyed by
    `user_id`; the partial unique index allows this because each row
    has a different `user_id`. The leaderboard queries finished state
    by `user_id` for individual-ball formats, by `event_team_id` for
    scramble. Do not copy the `hole_scores` "both set" pattern into
    `round_submissions` — the unique indexes would conflict.
65. **`scoreForBasis(row, basis)` expands to: `'gross'` → `row.strokes`;
    `'net'` → `netScoreForHole(row.strokes, courseHandicap(playerIndex, teeSlope), holeStrokeIndex)`.** The net path requires lookups in `course_holes`
    (for `stroke_index`) and `league_memberships` (for
    `league_handicap_index`). Pre-fetch both in bulk at the start of
    any engine call that uses `scoreForBasis` — do not issue per-row
    queries inside the hole loop.

---

## What NOT to build in v1 (explicit scope boundary)

- Scorecard photo OCR (see hard rule 1)
- Native iOS/Android app
- Push notifications, SMS
- Real-money payment processing
- A message board / in-app chat (the roster's "email league" bulk
  action is sufficient — see `architecture.md` roster screenshot notes)
- Websocket-based "live" leaderboards — periodic polling/refresh
  (confirmed: every 30 seconds, see the magic-number table in
  `technical-reference.md` §3) is sufficient and far cheaper to host
- External course-rating database integration
- Season awards/stats beyond what falls out naturally from querying
  `hole_scores` (no separate stats-tracking subsystem to build — it's
  reporting, not new data capture)

---

## Build order

Build in this order; each step depends on the ones before it.

1. **Database schema + RLS policies** (`technical-reference.md` §1–2)
   for every table. Nothing else can be meaningfully tested without
   this.
2. **Auth** — Supabase Auth, email/password + magic link. Implement
   the `handle_new_auth_user` trigger from `technical-reference.md` §1
   as part of this step, not as an afterthought — `public.users` rows
   must be created automatically the moment `auth.users` rows are,
   never manually. Do not add a password field anywhere in
   `public.users`; credentials are Supabase Auth's responsibility
   entirely.
3. **League / season / event CRUD, league invites, and course
   portfolio management.** This is the widest single step in the build
   order (confirmed — Claude Code flagged it as worth splitting in
   practice, even though it's one dependency-correct unit: nothing in
   step 4 onward works without all of it). Split into two practical
   sub-steps; both still need to land before step 4:

   **3a — League / season / event CRUD.** The per-event configuration
   surface (format, team size, counts_toward_handicap, sub/ghost/
   no-show rules, skins settings) — see the config table in
   `architecture.md` §4. Build the plain forms for league/roster setup
   here; these were deliberately not mocked up (low UX uncertainty).
   **The event creation form must collect `tee_time_start` and
   `tee_time_interval_minutes` (default 8) at this step** — `events`
   requires `tee_time_start NOT NULL` with no fallback default, since
   step 4's scheduler consumes these values rather than inventing
   them. Confirmed: no chicken-and-egg problem, just needs to actually
   be a field on this form, not assumed to exist by the time step 4
   runs.

   **3b — League invites and course portfolio management.**
   **League invites** (`league_invites` — generate a token-based
   link/code always, optionally also send via **Resend** (hard rule
   44) using the template in `technical-reference.md` §4, if
   `invited_email` is provided) and **course portfolio management**
   (create/edit a course belongs to its creator only, per hard rule
   28). 3b doesn't strictly depend on 3a being finished — build
   whichever is more convenient first — but both must be done before
   step 4.
4. **Round-robin scheduler** (`architecture.md` §3.1,
   `technical-reference.md` §5) — including manual pairing locks that
   survive regeneration, and the format-change rotation-memory reset.
   Remember: no rotation-state table — the scheduler queries history
   on every call.
5. **Manual score entry screen** (`architecture.md` §3.6) — the core
   v1 feature. Build exactly to the interaction spec in hard rule 2,
   including OUT/IN/TOTAL and front-9/back-9 navigation.
6. **Event-level leaderboard** — gross/net toggle, in-progress vs.
   finished player states (finished = a `round_submissions` row
   exists, per hard rule 43 — nothing else).
7. **Handicap engine** (`architecture.md` §3.2,
   `technical-reference.md` §1 and §5) — ESC, differential, index
   calculation, provisional/official/admin-assigned status, **and the
   `on_handicap_history_change` trigger** that keeps
   `league_memberships.league_handicap_index` in sync (hard rule 41) —
   build the trigger here, not as a later patch.
8. **Points / season standings engine** (`architecture.md` §3.3) —
   ship with the default formula (hard rule 7), versioned so it's
   swappable later.
9. **Skins engine** (`architecture.md` §3.4) — including the
   `'team'` basis for scramble weeks.
10. **Treasury ledger** — bookkeeping only, tied to skins payouts and
    manual dues entries.
11. **Roster view** — including the per-league contact-visibility
    setting and the public standings/roster visibility behavior
    (invite-only membership, publicly viewable read access).
12. **Conflict resolution queue** — admin-facing view of open
    `score_conflicts`, with a visible badge/count so it can't go
    unnoticed indefinitely (Phase 5 UX risk finding).

---

## Before writing any code

Confirm understanding of this handoff and the two companion documents,
and surface any ambiguity you find — anything that seems
underspecified, anything that seems to conflict between
`architecture.md` and `technical-reference.md`, or any place where you
find yourself about to make a judgment call that isn't already
covered by the hard rules or the config table. Ask before proceeding,
rather than silently picking an interpretation and building on top of
it.
