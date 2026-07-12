# Golf League App — Architecture Document

> Working name: TBD. A free, multi-tenant web app for running golf leagues:
> league setup, round-robin scheduling, scorecard-photo score entry,
> live leaderboards, handicaps, points standings, skins, and treasury.

## V1 scope note

To keep this genuinely free to operate (not just free to use), **OCR
scorecard scanning is deferred out of v1.** Cloud OCR APIs cost money
per scan and this app is multi-tenant — usage isn't bounded to one
league, so the bill would land on whoever hosts it. V1 ships with
**manual score entry only.**

Everything in sections 2–6 describing scorecard scans, OCR confidence,
and OCR-specific conflict handling is **fully designed but deferred**
— build it later if/when there's a funding plan (or a switch to a
free/self-hosted OCR engine) to justify it. The `scorecard_scans` table
and `ocr_confidence`/`was_corrected` columns on `hole_scores` are
harmless to include in the v1 schema now (they just stay unused/null),
which makes adding OCR later an additive change, not a migration.
**The v1 manual entry screen is now fully designed** — see section 3.6
and the new `round_submissions` table below.

Native mobile app is a "eventually" goal, not v1 — noted here so the
push-notification/app-store-cost questions that come with it aren't
forgotten when that's revisited.

---

## 1. System overview

```
┌─────────────────────────────┐  ┌─────────────────────────────┐
│           CLIENT             │  │       CLIENT (camera)        │
│   Web app (mobile-first)     │  │   Photo capture / upload     │
└───────────────┬───────────────┘  └───────────────┬───────────────┘
                │                                   │
                ▼                                   ▼
┌─────────────────────────────────────────────────────────────────┐
│                         APPLICATION LAYER                        │
│  ┌───────────┐ ┌───────────────┐ ┌─────────────┐ ┌────────────┐ │
│  │   Auth    │ │ League/Event  │ │  Scoring &  │ │ Handicap & │ │
│  │  service  │ │    service    │ │ OCR review  │ │  points    │ │
│  │           │ │ (scheduler)   │ │   service   │ │   engine   │ │
│  └───────────┘ └───────────────┘ └─────────────┘ └────────────┘ │
└───────┬─────────────────┬────────────────┬───────────────┬──────┘
        │                 │                │               │
        ▼                 ▼                ▼               ▼
┌──────────────┐  ┌──────────────┐  ┌──────────────┐ ┌─────────────┐
│  Postgres DB  │  │ Image storage │  │ OCR provider │ │  Email/auth │
│ (multi-tenant)│  │  (scorecards)  │  │ (external)   │ │   provider  │
└──────────────┘  └──────────────┘  └──────────────┘ └─────────────┘
```

**Why this shape:**
- Every league's data lives in the same Postgres instance, scoped by `league_id` — multi-tenant from day one (not bolted on later).
- OCR is an external dependency, not something we build — isolate it behind a "Scoring & OCR review" service so the provider can be swapped without touching the rest of the app.
- Auth and image storage are also best handled by existing free-tier providers (e.g. Supabase: Postgres + Auth + Storage in one), so the application layer focuses on golf-specific logic, not infrastructure.

**Confirmed stack** (no longer a suggestion — this is the stack to scaffold with):
- Frontend: Next.js, **App Router**, mobile-first responsive layout
- Backend: Next.js API routes (or Route Handlers under the App Router)
- Database: Postgres via **Supabase**
- Auth: **Supabase Auth** — email/password + magic link (Supabase Auth sends its own login/magic-link emails internally; this is separate from the invite emails below)
- Transactional email (invites only): **Resend** (free tier: 100/day) — chosen over Supabase's built-in emailer specifically for its higher free-tier limit (3/hour would be a real constraint the moment more than a couple of invites go out close together)
- Image storage: **Supabase Storage** (dormant in v1 — only used once OCR ships, per the V1 scope note)
- OCR: not built in v1 (see V1 scope note above)

**Project setup, since none exists yet:** scaffold the Next.js project
first; the Supabase project (and its connection string/keys) gets
created as part of that setup, not assumed to already exist. Both the
Supabase credentials and the Resend API key belong in `.env.local`
(never committed) — `NEXT_PUBLIC_SUPABASE_URL`,
`NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (used only
server-side, e.g. inside the `SECURITY DEFINER` function callers and
anything needing to bypass RLS deliberately — never exposed to the
client), and `RESEND_API_KEY`.

**Multi-tenant data isolation — enforced at the database, not just in
application code.** "Remember to filter by `league_id` in every query"
is a convention that silently breaks the first time someone forgets it
in one query, and the consequence is one league seeing another
league's roster contact info or scores. Use Postgres **Row-Level
Security (RLS) policies** on every league-scoped table, keyed off
`league_memberships` (a query can only return rows for leagues the
requesting user belongs to). This makes isolation a property of the
database itself, not something every future query has to remember to
do correctly.

**Public read access (standings/roster, per the resolved visibility
decision) uses a separate mechanism, not a relaxed RLS policy on the
base tables.** Standard row policies are keyed on `auth.uid()`, which
is null for an unauthenticated visitor — so public access is served
through `SECURITY DEFINER` database functions that return only a
curated set of safe columns (name, team, scores, points, handicap),
called by the unauthenticated/anon role. These functions never return
`email` or `phone` under any circumstance, regardless of what
`roster_contact_visibility` is set to — that setting only governs
visibility *between league members*, and has no bearing on
public/anonymous access, which never sees contact info at all, full
stop. See `technical-reference.md` §2 for the actual function
signatures.

**Course/tee data entry is manual only in v1.** Admins enter course
name, tee names, par, course rating, and slope by hand when setting up
an event — there's no integration with an external course-rating
database/API. This keeps the app's operating cost at zero (no API
dependency to pay for) and matches the "deferred OCR for the same
reason" decision made earlier. This is still true even with the
future searchable course catalog idea (§2, "Courses" section) — that
catalog, whenever it's built, would be internal/admin-curated data,
not a paid external API integration.

---

## 2. Data model (ERD)

### Core identity & league structure

```
users
├── id (pk, = auth.uid() — same id as Supabase Auth's auth.users row, kept in sync via a signup trigger, see technical-reference.md §1)
├── email (unique)
├── phone (nullable)
├── display_name
├── created_at
```

**Credentials live in Supabase Auth's own `auth.users` table, not
here — a real mismatch in an earlier draft, which had a
`password_hash` column on `public.users`.** `public.users.id` is the
same UUID as the corresponding `auth.users.id` (i.e. `auth.uid()`),
created automatically via a trigger the moment Supabase Auth creates
the underlying auth row (either signup path: email/password or magic
link). `public.users` is purely a profile table layered on top — name,
phone, anything else app-specific — never credentials. See
`technical-reference.md` §1 for the trigger.

**Phone has no dedicated capture step at signup** — signup only needs
whatever Supabase Auth itself requires (email + password, or just
email for magic link). Phone is optional and captured later via a
"my profile" settings screen, editable any time, same as updating a
display name.

```
leagues
├── id (pk)
├── name
├── created_by (fk -> users.id)
├── settings (jsonb)              -- reserved for future free-form league preferences not yet modeled as explicit columns; NOT used for sub/ghost/no-show rule inheritance (see note below — that happens at event-creation time in the UI, not via this field)
├── roster_contact_visibility      -- 'all_members' | 'admins_only', per-league setting
├── score_entry_permission         -- 'admins_only' | 'group_members_and_admins'
├── created_at

league_memberships
├── id (pk)
├── league_id (fk -> leagues.id)
├── user_id (fk -> users.id)
├── role                           -- 'admin' | 'player' | 'sub_only'
├── league_handicap_index          -- this league's view of the player's handicap
├── handicap_status                -- 'provisional' | 'official' | 'admin_assigned'
├── manual_override_value          -- nullable; set when an admin directly assigns a handicap
├── manual_override_by (fk -> users.id, nullable)
├── manual_override_at (nullable)
├── joined_at

league_invites
├── id (pk)
├── league_id (fk -> leagues.id)
├── invited_by (fk -> users.id)
├── invited_email (nullable)       -- null = link/code only; present = also send an email containing the link
├── role                           -- 'admin' | 'player' | 'sub_only', the role this invite grants on acceptance
├── token (unique)                 -- the shareable link/code itself
├── status                         -- 'pending' | 'accepted' | 'revoked' | 'expired'
├── expires_at
├── accepted_at (nullable)
├── accepted_by (fk -> users.id, nullable)

seasons
├── id (pk)
├── league_id (fk -> leagues.id)
├── name                           -- e.g. "Summer 2026"
├── start_date
├── end_date

season_teams
├── id (pk)
├── season_id (fk -> seasons.id)
├── team_number                    -- stable label, e.g. 1, 2, 3 (matches roster screenshot)
├── name (nullable)                -- optional display name

season_team_members
├── id (pk)
├── season_team_id (fk -> season_teams.id)
├── user_id (fk -> users.id)
├── season_id (fk -> seasons.id, denormalized, trigger-populated — never set directly by the app)
└── UNIQUE (season_id, user_id)   -- at most one team per season per user
```

**A player on two different teams in the same season was previously
possible — a real gap, not an intentional looseness.**
`UNIQUE (season_team_id, user_id)` only prevented being listed twice
on the *same* team; nothing stopped someone appearing on Team 1 and
Team 2 in the same season simultaneously, which doesn't make sense (a
player has one team per season, not several). Resolved the same way
the rest of this design resolves ambiguity — at the database, not by
assuming the app gets it right: `season_id` is denormalized directly
onto `season_team_members` (Postgres can't `UNIQUE` across a join, so
this is the standard way around that), kept in sync by a trigger so
the app never sets it by hand, with `UNIQUE (season_id, user_id)`
doing the actual enforcement.

**Invites support both delivery methods, admin's choice per invite
(a real gap in earlier drafts — "joining requires an invite" was
policy with no actual table).** Every invite always has a `token` —
the shareable link/code an admin can copy and send via any channel
they want (text, the league's group chat, in person). `invited_email`
is optional: when an admin fills it in, the app *also* sends an email
containing that same link; when left blank, the admin is just handed
the link/code to distribute themselves. There's no separate "delivery
method" setting — the presence of `invited_email` is itself the
signal. Accepting an invite (clicking the link, or entering the code)
creates a `league_memberships` row with the invite's specified `role`
and marks the invite `accepted`.

### Courses (needed for accurate net scores & handicap)

```
courses
├── id (pk)
├── name
├── created_by (fk -> users.id) -- NOT NULL; the "portfolio" owner, see note below

course_tees
├── id (pk)
├── course_id (fk -> courses.id)
├── name                           -- e.g. "White", "Blue"
├── course_rating                  -- CR, 18-hole
├── slope_rating                   -- Slope, 18-hole
├── front9_course_rating (nullable)  -- separate real rating, not half of the 18-hole CR
├── front9_slope_rating (nullable)
├── back9_course_rating (nullable)
├── back9_slope_rating (nullable)

course_holes
├── id (pk)
├── course_tee_id (fk -> course_tees.id)
├── hole_number   (1-18)
├── par
├── stroke_index  (1-18, unique per tee — difficulty ranking, drives net-score stroke allocation)
```

**Courses are a "portfolio" model, not league-scoped and not a shared
mutable record (resolved after explicit design discussion — an earlier
draft left this genuinely ambiguous, with no RLS policy at all).** Any
admin can create a course; **only that admin can edit or delete it**.
Other league members get read-only access, scoped to courses actually
used by an event in a league they belong to — never write access. This
sidesteps the "who can edit a shared record" problem entirely, since
there's never a record two different leagues' admins can both mutate.

**Global search is a deliberate future feature, not built in v1.** The
longer-term idea (confirmed as a real goal, not just a maybe) is a
searchable, possibly curated catalog of courses admins can browse and
**import from** — importing would create a new row in *their own*
portfolio, copying the catalog's data, never pointing back to a shared
record. Because importing only ever produces a new owned row, this
needs zero migration to the v1 schema when it's eventually built — it
slots in additively. See `technical-reference.md` §2 for the actual
owner-write/participant-read RLS policies.

### Events (the unit that varies week to week)

```
events
├── id (pk)
├── season_id (fk -> seasons.id)
├── event_number
├── date
├── course_tee_id (fk -> course_tees.id)
├── holes_played                    -- 9 | 18
├── start_hole                       -- 1 | 10; only meaningful when holes_played = 9 (which nine: front/back)
├── format                          -- 'individual_stroke' | 'team_stroke' | 'scramble' | 'best_ball' | ...
├── team_size                       -- integer, only meaningful for team formats
├── team_stroke_basis               -- 'combined' | 'matched', only meaningful when format = 'team_stroke'
├── counts_toward_handicap          -- boolean, admin-set per event; CHECK constraint forbids true when format = 'scramble'
├── sub_scoring_rule                -- 'counts_for_sub' | 'counts_for_absent', defaults to 'counts_for_sub' per event (no separate league-level storage — see note below)
├── ghost_rule                      -- 'fixed_penalty' | 'short_handed', defaults to 'fixed_penalty' per event (no separate league-level storage — see note below)
├── ghost_penalty_formula           -- 'double_par' | 'net_double_bogey' | 'custom_value', only set when ghost_rule = 'fixed_penalty'
├── ghost_penalty_custom_value      -- nullable integer, only set when ghost_penalty_formula = 'custom_value'
├── short_handed_points_rule        -- 'score_stands_no_penalty' | 'forfeit_missing_slot', only meaningful when ghost_rule = 'short_handed'
├── skins_enabled
├── skins_buyin_amount
├── skins_basis                     -- 'gross' | 'net' | 'both' | 'team'
├── skins_tie_rule                  -- 'void_hole' | 'carry_over'
├── points_scoring_basis            -- 'gross' | 'net', independent of skins_basis, defaults to 'net'
├── points_rule_version             -- e.g. 'per_hole_1_0.5_0' (the default formula)
├── team_no_show_rule               -- 'forfeit_full_points' | 'voided', defaults to 'forfeit_full_points' per event (no separate league-level storage — see note below)
├── tee_time_start
├── tee_time_interval_minutes       -- default 8 (matches the real BNHL schedule screenshot)

event_teams
├── id (pk)
├── event_id (fk -> events.id)
├── season_team_id (fk -> season_teams.id, nullable)   -- null if ad-hoc team (e.g. one-off scramble grouping)
├── no_show                          -- boolean, admin-marked

event_team_members
├── id (pk)
├── event_team_id (fk -> event_teams.id)
├── user_id (fk -> users.id)
├── is_sub                          -- boolean
├── sub_for_user_id (fk -> users.id, nullable)

event_pairings
├── id (pk)
├── event_id (fk -> events.id)
├── team_a_id (fk -> event_teams.id)
├── team_b_id (fk -> event_teams.id, nullable)   -- null = a bye (odd team count), not "non-head-to-head" — every format is head-to-head; see §3.1 for confirmed bye handling
├── tee_time
├── tee_time_slot_index              -- fixed ladder position (4:15, 4:23, ...), independent of which teams sit in it
├── locked                           -- boolean; survives schedule regeneration (§3.1)
```

**"League default, event override" is a UI behavior, not a stored
inheritance chain (previously unspecified — a real gap).** Every rule
on `events` (`sub_scoring_rule`, `ghost_rule`, `team_no_show_rule`,
etc.) has its own fixed `DEFAULT` value at the column level, full stop
— there is no runtime lookup into `leagues.settings` or anywhere else
to resolve "what does this league usually do." `leagues.settings`
(JSONB) is reserved for genuinely free-form future preferences that
haven't earned an explicit column yet — it is **not** read by any v1
logic. The actual "default" experience for an admin creating a new
event is a **form pre-fill**: the event-creation UI can copy values
from the most recent prior event in the same season (a query, not a
schema feature), so admins aren't re-selecting every setting every
week — but if that prior event doesn't exist yet (the season's first
event), the column-level `DEFAULT` is what's used. Nothing about the
*data model* needs to change to support this; it's purely a frontend
convenience.

### Score conflicts

```
score_conflicts
├── id (pk)
├── event_id (fk -> events.id)
├── hole_number
├── user_id (fk -> users.id, nullable)
├── event_team_id (fk -> event_teams.id, nullable)
├── source_a_hole_score_id (fk -> hole_scores.id)
├── source_b_hole_score_id (fk -> hole_scores.id)
├── winning_hole_score_id (fk -> hole_scores.id, nullable)  -- set on resolution; must be source_a or source_b
├── status                          -- 'open' | 'resolved'
├── resolved_by (fk -> users.id, nullable)
├── resolved_at (nullable)
└── CHECK (user_id IS NOT NULL OR event_team_id IS NOT NULL)  -- hole_scores has this same constraint; previously missing here despite tracking the same discrimination
```

### Scores

```
scorecard_scans
├── id (pk)
├── event_id (fk -> events.id)
├── image_url
├── uploaded_by (fk -> users.id)
├── ocr_status                      -- 'pending' | 'reviewed' | 'failed'
├── created_at

hole_scores
├── id (pk)
├── event_id (fk -> events.id)
├── scorecard_scan_id (fk -> scorecard_scans.id, nullable)   -- null if manually entered, no scan
├── user_id (fk -> users.id, nullable)         -- set for: individual_stroke, best_ball, team_stroke (who played this ball). NULL only for scramble (no individual ball)
├── event_team_id (fk -> event_teams.id, nullable)  -- set for: scramble (only), best_ball, team_stroke (which team this player was playing for). NULL only for individual_stroke
├── hole_number
├── strokes
├── is_ghost                        -- true for ghost_rule = 'fixed_penalty' assigned scores; skins engine checks this flag directly
├── ocr_confidence                  -- 0.0-1.0, null if manually entered
├── was_corrected                   -- boolean, true if a human edited the OCR value
├── edited_by (fk -> users.id, nullable)
├── edited_at (nullable)
```

**`hole_scores` write pattern — the complete truth, not just the `individual_stroke` case
(a real gap: pseudocode filtered on `event_team_id` but the architecture implied
`user_id` and `event_team_id` are mutually exclusive, which broke those filters).**

| Format | `user_id` | `event_team_id` |
|---|---|---|
| `individual_stroke` | set (who played) | **NULL** |
| `scramble` | **NULL** (no individual ball) | set (which team's shared score) |
| `best_ball` | set (who played their ball) | **also set** (which team they played for) |
| `team_stroke` | set (who played their ball) | **also set** (which team they played for) |

For `best_ball` and `team_stroke`, **both columns are set on the same row** — player
identity and team membership together. This is permitted by the schema's CHECK
(`user_id IS NOT NULL OR event_team_id IS NOT NULL` allows both), and is the correct
pattern for the scoring engines to filter efficiently. The earlier architecture text
saying `event_team_id` is "set for scramble/team-shared scores" was imprecise — it
should have said "set for scramble (exclusively)" and "set alongside `user_id` for
`best_ball`/`team_stroke`."

```
round_submissions
├── id (pk)
├── event_id (fk -> events.id)
├── user_id (fk -> users.id, nullable)              -- set for individual_stroke, best_ball, team_stroke (one row per player)
├── event_team_id (fk -> event_teams.id, nullable)  -- set for scramble ONLY (one row per team); NOT also set alongside user_id here, unlike hole_scores
├── submitted_by (fk -> users.id)
├── submitted_at

handicap_history
├── id (pk)
├── league_id (fk -> leagues.id)
├── user_id (fk -> users.id)
├── event_id (fk -> events.id)
├── gross_score
├── adjusted_gross_score            -- after Equitable Stroke Control
├── course_rating
├── slope_rating
├── differential                    -- (AGS - CR) * 113 / Slope
├── counted_toward_handicap         -- boolean, mirrors events.counts_toward_handicap
├── resulting_handicap_index        -- the index AFTER this round was factored in
└── UNIQUE (league_id, user_id, event_id)

pending_nine_hole_differentials
├── id (pk)
├── league_id (fk -> leagues.id)
├── user_id (fk -> users.id)
├── event_id (fk -> events.id)      -- the 9-hole event this differential came from
├── differential
└── UNIQUE (league_id, user_id)     -- enforces "at most one pending at a time" directly in the schema
```

**`pending_nine_hole_differentials` was in the DDL (`technical-reference.md`
§1) but missing from this narrative ERD** — a real gap, since
`architecture.md` is meant to be readable as the canonical data model
on its own, not just a prose companion to the DDL. Added here; see
§3.2 for the combining algorithm that uses it.

**The one-row-per-player-per-event uniqueness assumption — confirmed,
not just assumed.** This holds because only formats where each player
posts their own individual round write to `handicap_history` at all:
`individual_stroke`, `team_stroke`, and `best_ball` (each player plays
their own ball even on a team). `scramble` writes nothing here by
default (`counts_toward_handicap = false`). There's no format in this
design where a single player could contribute scores to *multiple*
team entries within the same event, so the constraint can't be
violated by a legitimate format — if it ever fires, that's a real bug,
not an edge case the schema needs to accommodate.

### Skins & treasury

```
skins_results
├── id (pk)
├── event_id (fk -> events.id)
├── hole_number
├── basis                           -- 'gross' | 'net' | 'team' (never 'both' here — see note in technical-reference.md §1: 'both' is an events-level trigger to run this engine twice, not a result-row value)
├── winning_user_id (fk -> users.id, nullable)   -- null if voided/tied, or when basis = 'team'
├── winning_team_id (fk -> event_teams.id, nullable)   -- set when basis = 'team'
├── carried_over                    -- boolean

ledger_entries
├── id (pk)
├── league_id (fk -> leagues.id)
├── user_id (fk -> users.id)
├── event_id (fk -> events.id, nullable)        -- null for season-level dues etc.
├── type                            -- 'dues_in' | 'skins_payout' | 'adjustment'
├── amount
├── note
├── created_at
```

### Points / standings (derived, not stored redundantly where possible)

Season standings and event leaderboards are **computed from `hole_scores` +
`event_pairings` + the event's points rules**, not stored as a separate
running total. This avoids a whole class of bugs where the stored total
drifts from the underlying scores after a correction. Cache/materialize
for performance later if needed — don't design the cache as the source
of truth.

---

## 3. Core algorithms

### 3.1 Round-robin scheduler

**Goal:** given a season's `season_teams` and a fixed ladder of tee-time
slots, generate `event_pairings` for each event that avoid repeat
matchups as long as possible, while allowing manual locks/overrides
that survive regeneration.

**Approach:** standard round-robin tournament scheduling (circle method):
1. If the team count is odd, add a "bye" placeholder.
2. Arrange teams in two rows facing each other; one team stays fixed,
   the rest rotate one position each round.
3. Each rotation produces one full round of non-repeating pairings.
4. Once all rotations are exhausted (n-1 rounds for n teams), repeat
   the cycle — matchups will necessarily start repeating at that point;
   this is unavoidable and expected once a season runs longer than a
   full cycle.

**`event_pairings.team_b_id = NULL` means a bye — confirmed reading,
applies to every format, not just team formats (a real question worth
answering explicitly, not leaving implicit).** Any format —
`individual_stroke` included, since a single player is just a
`team_size = 1` "team" in this schema — can have an odd number of
entrants in a given event, and whichever side draws the bye gets
`team_b_id = NULL` for that pairing. What a bye means concretely:
- The bye recipient still plays their own round normally — scores are
  entered, and handicap accrual works exactly as it would for any
  other player/team. A bye affects *pairing*, not *participation*.
- For points purposes, a bye produces **no points either way** for
  that event — analogous to `team_no_show_rule = 'voided'`, but for a
  scheduling-parity bye rather than an absence. There is no opponent
  to compare against, so there is nothing to award or forfeit.
- **The bye slot rotates** — the circle method's standard odd-team-
  count handling already ensures the same team isn't stuck with the
  bye every cycle; this falls out of the existing algorithm rather
  than needing a separate rule.

5. **Manual overrides:** before generating event *N*, check for any
   pairing rows in `event_pairings` already marked `locked = true`.
   Hold those fixed; run the circle-method algorithm only on the
   remaining unlocked teams/slots.
6. **Format changes reset the rotation memory.** If `event.team_size`
   or the active `season_team` roster differs from the prior event
   (e.g. a scramble week), the round-robin "who's played whom" state
   does not carry across that boundary. Resume a fresh rotation
   afterward using the same algorithm against whatever roster is
   active for the new format.
7. **Whole-team no-shows:** if a team is marked `no_show = true` for an
   event (set by an admin, e.g. after the fact when scores never come
   in), their scheduled opponent's pairing result is resolved per
   `events.team_no_show_rule`:
   - `forfeit_full_points` — the present team is awarded that
     pairing's full points, no scores required.
   - `voided` — neither side gets points for that pairing; it's
     excluded from both teams' points totals for the season (not
     scored as a zero).
   The no-show team itself is excluded from that event's rotation
   memory for scheduling purposes — they didn't "play" anyone, so it
   shouldn't count as a matchup when avoiding repeats later.

**Rotation state is derived by replaying history, not stored as its
own table (confirmed deliberate, not an oversight — Claude Code
correctly flagged this as worth confirming rather than assuming).**
There is no `rotation_state` table or "current position in the cycle"
column anywhere. Generating event *N*'s pairings means querying every
prior `event_pairings` row in the same season and replaying the circle
method against that history to find the next non-repeating
arrangement. The exact filter for "what counts as prior history for
this purpose," matching rule 6 above: **only include past pairings
from events whose `format`, `team_size`, and active `season_team`
roster match the event being scheduled now.** A scramble week's
pairings (different format) are simply skipped when computing rotation
position for the next individual-stroke week — they're invisible to
the algorithm, not specially handled. This keeps the scheduler
stateless and trivially correct after any manual edit to history
(editing a past event's pairings just changes what the next
regeneration sees, with nothing else to keep in sync).
8. **Tee time generation (previously unspecified — the scheduler only
   decided who plays whom, not what time anyone actually tees off).**
   The admin sets `tee_time_start` and `tee_time_interval_minutes` per
   event (default interval: 8 minutes, matching the real BNHL schedule
   screenshot). Slot *N*'s tee time is simply
   `tee_time_start + N × interval`. The round-robin algorithm above
   only assigns which teams occupy which `tee_time_slot_index` — it
   never invents the actual clock times. A reasonable UI default is to
   pre-fill a new event's start time/interval from the previous event
   in the same season, but that's a form-default convenience, not a
   schema requirement.

### 3.2 Handicap calculation (USGA-style differential method)

Per round, once `hole_scores` are confirmed for a player on an event
where `counts_toward_handicap = true`:

0. **Course Handicap conversion (a real gap in the original draft —
   referenced but never stated):** ESC capping needs the player's
   **Course Handicap** for *this specific course/tee*, not their raw
   Handicap Index — these are different numbers. Convert first:

   ```
   Course Handicap = ROUND(Handicap Index × (Slope Rating / 113))
   ```

   This uses the same `113` constant as the differential formula
   below, but for a different purpose (converting an index into a
   course-specific number, vs. converting a score into an index
   contribution) — don't conflate the two formulas just because they
   share a constant.

1. **Equitable Stroke Control (ESC):** cap each hole's score using the
   Course Handicap computed above. This is the official WHS table,
   given here as a literal lookup, not left to interpretation:

   | Course Handicap | Max score per hole |
   |---|---|
   | 9 or less | Double bogey (par + 2) |
   | 10–19 | 7 |
   | 20–29 | 8 |
   | 30–39 | 9 |
   | 40 and above | 10 |

   Sum the capped holes → `adjusted_gross_score`.
2. **Differential:** `(adjusted_gross_score - course_rating) * 113 / slope_rating`.
3. **Handicap index:** take the best **8** differentials out of the
   player's most recent **20** rounds (standard WHS values — fixed,
   not configurable per league), average them, multiply by 0.96.
4. Write one `handicap_history` row per round with the differential
   and the resulting index *as of that round* — this gives the
   round-by-round table seen in the LeagueGolfer screenshots (with
   color-coded rows for "counted" vs "not counted") for free.

**New player eligibility.** A player needs **3** qualifying rounds
(`counts_toward_handicap = true`) before getting an official index.
Before that:
- `league_memberships.handicap_status = 'provisional'`, and any
  index shown is computed from however few rounds exist (1 or 2),
  clearly labeled as provisional in the UI — not withheld entirely.
- Once the 3rd qualifying round is recorded, status flips to
  `'official'` and the standard best-8-of-20 calculation takes over.
- **Admin override, at any time:** an admin can directly set
  `league_memberships.manual_override_value`, which sets
  `handicap_status = 'admin_assigned'` and takes precedence over the
  computed index entirely (e.g. for a new league member whose
  handicap is already established elsewhere). The computed index
  keeps accumulating in `handicap_history` underneath even while an
  override is active, so removing the override later reveals an
  up-to-date computed value rather than a stale one.

**Sync mechanism — how the "live" number stays current (a real gap in
earlier drafts).** `handicap_history.resulting_handicap_index` is
written per round, but the number every other part of the app actually
reads is `league_memberships.league_handicap_index` — used by the
roster, by the score-entry screen's net-score allocation, and by the
`assertCanEnterScores` flow. Nothing previously described how the
first stays in sync with the second. Resolved with a **Postgres
trigger** on `handicap_history` (consistent with this design's
existing bias toward DB-enforced correctness rather than an app-layer
update call that's easy to forget on some future code path) — see
`technical-reference.md` §1 for the actual function and trigger.

The key design point: `league_handicap_index` is **always** the single
number every consumer should read — nobody needs to branch on
`handicap_status` to decide whether to read this column or
`manual_override_value` instead. Setting an override copies the
override value directly into `league_handicap_index`; the trigger that
fires on every new round explicitly skips updating it whenever
`handicap_status = 'admin_assigned'`, so a new round being recorded
never silently overwrites an active override. Clearing an override
flips the status away from `'admin_assigned'` first, then triggers a
recompute — which is what makes "remove the override, reveal an
up-to-date computed value" actually true rather than aspirational.

**Ghost (no-show, no sub) scoring.** When `ghost_rule = 'fixed_penalty'`,
the assigned per-hole score follows `ghost_penalty_formula`:
`'double_par'` (par + 2 on every hole), `'net_double_bogey'`, or
`'custom_value'` (a flat admin-entered number per hole, stored in
`ghost_penalty_custom_value`).

**`'net_double_bogey'` formula, confirmed (previously described only
in prose, not given as an actual formula — a real gap):**

```
ghostStrokes = (par + 2) - strokesReceivedOnHole(courseHandicap, strokeIndex)
```

This is the gross double-bogey value (`par + 2`) minus whatever
stroke(s) the missing player would have received on that hole given
their own Course Handicap — using the same `strokesReceivedOnHole`
function defined for net scoring (§ below). In plain terms: a low-
handicap player's ghost penalty is closer to a flat double bogey,
while a high-handicap player's ghost penalty is reduced by however
many strokes they'd normally get on that hole — matching the "what
would a bogey golfer of this handicap likely have shot" intent behind
the option's name, with a literal formula now backing it rather than
just prose.

Ghost-assigned scores are written to
`hole_scores` like any other score, **flagged via `is_ghost = true`**,
and excluded from skins entirely (a ghost can't win a skin) regardless
of the event's skins settings.

**The `is_ghost` flag, not a join, is what the skins engine checks.**
An earlier draft of this doc said ghost scores are excluded "like any
other score" without specifying the mechanism — that was a real gap.
Checking exclusion via a join through `event_team_members` (looking
for an absent player) is fragile and indirect; a flag directly on
`hole_scores` is the simpler, correct approach and is what's
implemented in the schema.

**`ghost_rule = 'short_handed'` mechanics (previously undefined):**
unlike `'fixed_penalty'`, no placeholder score is written at all — the
team or matchup simply proceeds using only the scores actually posted
by whoever showed up. What happens to *points* for that missing
player's slot is a separate, **configurable** setting
(`short_handed_points_rule`):
- `'score_stands_no_penalty'` — the matchup is scored from the present
  players' actual results only; being short-handed carries no
  additional points penalty.
- `'forfeit_missing_slot'` — only the specific matchup slot(s) tied to
  the missing player are recorded as a loss for points purposes. This
  is narrower than `team_no_show_rule` — it forfeits one slot, not the
  whole team, since the rest of the team did show up and play.

**Sub scoring rule mechanics (previously ambiguous — what actually
moves, not just whose name is on it).** The sub's score is **always**
recorded in `hole_scores` under the sub's own `user_id` — they're who
physically played, so that's whose strokes are real, regardless of
the rule. What `sub_scoring_rule` actually decides is narrower: whose
`handicap_history` the round feeds.
- `'counts_for_sub'` — a `handicap_history` row is written for the
  **sub**. The absent player gets no row for this event at all (same
  as a bye — their index simply doesn't move this round).
- `'counts_for_absent'` — a `handicap_history` row is written for the
  **absent player** instead, using the sub's actual scores as the
  input. The sub gets no `handicap_history` row from this round either
  — they were filling a slot, not building their own index from it.
- **In both cases, team/season points are computed from whatever score
  was actually posted, independent of this setting.** `sub_scoring_rule`
  only ever affects individual handicap bookkeeping, never points
  eligibility — a team doesn't lose or gain points based on which
  option is selected here.

**Net score requires stroke allocation — a previously-missing piece.**
Both net skins and net points need to know, per hole, whether a given
player receives a stroke there, which requires knowing each hole's
**stroke index** (difficulty ranking 1–18, not the same thing as par)
— `course_holes.stroke_index`. A player receives a stroke on a hole if
that hole's stroke index is ≤ their Course Handicap (and a second
stroke if their Course Handicap exceeds 18 and the stroke index is
also ≤ Course Handicap − 18). Net score for that hole is gross minus
strokes received. See `technical-reference.md` §5 for the literal
function.

**9-hole events use a different differential procedure (previously
unaddressed).** Since `holes_played = 9` is explicitly supported, the
standard 18-hole differential formula doesn't directly apply. The
approach here is a deliberately simplified version of the full WHS
9-hole combining procedure: compute a 9-hole differential using that
tee's 9-hole course rating/slope, then combine it with the player's
next (or most recent prior) *unmatched* 9-hole differential into one
combined entry for the 20-round pool. An unmatched 9-hole differential
sits pending rather than being inserted alone or replaced with an
estimated "expected" value — full WHS allows for that estimation path
when no second 9 arrives in time; this is explicitly not built in v1.
Revisit only if a league that plays 9s irregularly reports this as an
actual problem in practice, not preemptively.

**"Which nine" was a genuine gap — resolved with `events.start_hole`.**
On an 18-hole course, playing "9 holes" could mean the front 9 or the
back 9, and the app had no way to know which. `events.start_hole` is
`1` (front) or `10` (back); the holes actually in scope are
`[start_hole, start_hole + 8]`. **`hole_scores.hole_number` always
stores the real course hole number (1–18), never a relative 1–9
index** — so this is purely about which range is valid/expected for a
given event, not a remapping exercise, and joins against
`course_holes` (for par, stroke index) work unchanged either way.

**Front 9 and back 9 have genuinely different ratings in real golf —
not half of the 18-hole rating.** `course_tees` gained
`front9_course_rating`/`front9_slope_rating` and their back9
equivalents, nullable. They're required (in practice, via the app's
own validation when an admin sets up a tee that will host 9-hole
events) for any 18-hole tee that's ever used for a 9-hole event; a
dedicated 9-hole course (only 9 `course_holes` rows exist for that
tee) just uses the existing `course_rating`/`slope_rating` directly,
since there's no "other nine" to separately rate. See
`technical-reference.md` §5 `ratingForEvent` for the exact selection
logic.

**OUT/IN/TOTAL display only applies to 18-hole events.** For a 9-hole
event there's only one nine in play — showing a 9-hole round split
into its own "OUT" and an empty "IN" would be confusing, not helpful.
The manual entry screen (§3.6) shows a single 9-hole grid with one
TOTAL for 9-hole events, and the full OUT/IN/TOTAL treatment only for
18-hole events.

**Scramble (and similar shared-score formats) are simply excluded.**
No team handicap allowance table is needed: scramble events default
`counts_toward_handicap = false`, the engine never runs for that
event, and the team's gross score stands on its own. If a future
league genuinely wants scramble rounds to affect individual handicaps,
that's a deliberate, separate feature to design later — not something
this engine needs to support implicitly.

**Resolved: the schema, not the UI alone, prevents the contradictory
combination.** Could an admin set `counts_toward_handicap = true` on a
scramble event, where there's no individual score to feed the engine?
Rather than letting that happen and having the handicap engine
silently no-op (confusing — no error, nothing visibly wrong, the
number just doesn't update, looking like a bug), `events` has a `CHECK
(format != 'scramble' OR counts_toward_handicap = false)` constraint —
the combination is simply impossible to save, full stop. The UI should
still grey out or hide the toggle for scramble events as a matter of
good UX, but the real enforcement is the database constraint, not the
UI's cooperation.

**`best_ball` format (previously had no algorithm at all).** Unlike
scramble, each player plays their own ball the whole round — there's
no blended/shared score. A team's hole score for points purposes is
simply the minimum among that team's present players' individual
scores (gross or net, per `points_scoring_basis`). Because each
player's own real score was recorded, `counts_toward_handicap`
defaults to `true` for `best_ball` (unlike scramble's `false` default)
— every player's individual round still feeds their own handicap
history normally.

### 3.3 Points / standings engine

**Scoring basis is its own field, separate from skins.** `skins_basis`
only governs the skins game; it was never meant to drive the points
engine too, but no dedicated field existed for that — a real gap.
Points use `events.points_scoring_basis`: `'gross'` or `'net'`,
defaulting to `'net'` (net is the conventional basis for league match
points, since it accounts for handicap; gross is the exception, not
the default). This is independent of whatever `skins_basis` is set to
— a league could run net points with gross-only skins, or any other
combination.

**Default formula (ship with this; make it tunable later, not before):**
for a head-to-head pairing, points are awarded **per hole**, not per
match: **1 point** to whoever has the lower score on a hole (per
`points_scoring_basis`), **0.5 each** if tied, **0** to whoever shot
higher. A team's/player's event points are the sum across all holes
played. This matches the fractional-points pattern visible in the real
BNHL season-standings screenshot (totals like 92.50, not round
numbers), so it's a reasonable default to actually ship with — not a
placeholder formula that's obviously wrong, even though it's not yet
confirmed as the exact house rule for every league.

Stored as `events.points_rule_version` (a string key, e.g.
`'per_hole_1_0.5_0'`) rather than hardcoded, so a future per-event
override is an additive config change, not a rewrite.

The engine:

1. For each `event_pairing`, compute each side's result per hole using
   `points_scoring_basis` (not `skins_basis`).
2. Apply the event's point rule to produce each team's/player's points
   for that event.
3. Season standings = sum of points across all events in the season,
   sorted descending; `back` = leader's total minus this row's total.
4. Recomputed on demand from raw scores — never trust a cached total
   without the ability to rebuild it from source data.

**`team_stroke` had no defined algorithm at all — the one genuine
content gap Claude Code found in an otherwise fully-specified design.**
Unlike `best_ball` and `scramble` (which have one clear "official golf
format" meaning), `team_stroke` genuinely has two different
interpretations that change the points math materially, so this is
**configurable per event** via `events.team_stroke_basis`:

- **`'combined'`** (the default): a team's hole score is the **sum**
  of its present players' individual scores (per
  `points_scoring_basis`) for that hole — i.e. classic aggregate team
  stroke play. The two teams' combined hole scores are compared using
  the standard per-hole points formula above, exactly as if "the
  team" were a single entity with that summed score.
- **`'matched'`**: each player is paired against a specific
  counterpart on the opposing team — position 1 on Team A vs. position
  1 on Team B, position 2 vs. position 2, and so on — and points are
  awarded **per individual matchup**, then summed into the team's
  total. The pairing order is simply each team's `event_team_members`
  rows in creation order; this is a deliberate simplification (no
  separate "who plays whom within the team" config screen) rather
  than an oversight — if a league wants a specific player-vs-player
  matchup that isn't insertion order, an admin can achieve that by
  controlling the order players are added to the team.

**Unequal team sizes in `'matched'` mode (a real gap — naive pairing
would silently drop the extra player's holes from scoring entirely,
not handle them).** This happens when one team is short-handed
(`ghost_rule = 'short_handed'`, no sub available) — never from
`team_size` itself differing, since both teams in a pairing share the
same event-level `team_size`. Rather than inventing a new rule, this
reuses **the existing `short_handed_points_rule`** (already defined
for exactly this situation elsewhere): an unmatched player is the same
case as a missing matchup slot, just discovered from the pairing logic
instead of a missing-player check. `'forfeit_missing_slot'` awards the
fully-staffed team full points for that unmatched player's matchup;
`'score_stands_no_penalty'` means the unmatched slot simply contributes
nothing either way. See `technical-reference.md` §5
`computeTeamStrokePairing` for the literal handling.

**Ghost/superseded filtering applies uniformly across every scoring
engine, via one shared function (previously only spelled out for
skins, implied elsewhere — a real gap).** `best_ball`, `team_stroke`,
and skins all build their per-hole score lists from the same
`liveScoreRows` helper (`technical-reference.md` §5), which filters
both `is_ghost = false` and `is_superseded = false`. An earlier
version of the `best_ball` algorithm asserted "absent players simply
aren't in the list" without showing where that list actually comes
from — `hole_scores` does have a real row for a ghost-assigned score
(with `is_ghost = true`), so this needs active filtering, not absence
by construction.

Both modes still write each individual player's own gross score to
`handicap_history` independently (same as `best_ball` — `team_stroke`
is not a shared/blended-score format like `scramble`, regardless of
which basis is chosen for the team-vs-team comparison).

### 3.4 Skins engine

Skins basis is per-event (`events.skins_basis`), with **four** valid
values — this was previously inconsistent between sections of this
doc; resolved here:

- `'gross'` — individual-player-vs-field on gross score only.
- `'net'` — individual-player-vs-field on net score only.
- `'both'` — run the gross and net skins games independently,
  producing two separate sets of winners/payouts for the same event.
  This is the default for non-scramble formats.
- `'team'` — for scramble or other shared-score weeks: compare each
  `event_team`'s single per-hole score against every other team's, not
  individual players. Keyed on `event_team_id` instead of `user_id`.
  **Gross only** — there's no team "net" skins variant, consistent
  with the earlier decision not to build a scramble handicap
  allowance formula (§3.2). `skins_tie_rule` still applies the same way.
- An admin can also simply set `skins_enabled = false` for a given
  event if they'd rather skip skins entirely that week — this is an
  explicit per-event choice, not an automatic side effect of the
  format.

For whichever basis is active:
1. For a given event, for each hole 1..N: find the minimum score among
   all entrants (players or teams, per basis) who posted a score for
   that hole in that event.
2. If exactly one entrant has that minimum → they win the skin for that
   hole.
3. If tied → apply `skins_tie_rule`: either void the hole's skin
   entirely, or carry the pot to the next hole (accumulate until a
   single winner emerges).
4. Multiply skins won by `skins_buyin_amount` to produce a
   `ledger_entries` row per winner.
5. If `skins_basis = 'both'`, run steps 1–4 twice (once per basis),
   producing independent results for gross and net.

**Carry-over payout calculation (previously a real gap, not just an
edge case to note).** `skins_results.carried_over` being a boolean
told the engine *that* a hole's pot rolled forward, but not *how many*
holes had rolled in by the time someone finally won — if holes 3 and 4
both tie and hole 5 is won outright, the winner is owed **3×**
`skins_buyin_amount`, not 1×. The fix is `skins_results.carry_over_count`,
computed as a running total while the engine processes holes
sequentially (which it already does, in order) rather than via a
fragile backward walk counting consecutive prior `carried_over = true`
rows at payout time. **`'void_hole'` and `'carry_over'` are not the
same thing and must not be conflated:** voiding a hole means that
hole's pot is simply lost, not rolled — it does not increment the
running carry count the way an actual carry-over does. See
`technical-reference.md` §5 `computeSkins`/`recordSkinWin`/
`applyTieRule` for the literal running-count mechanics and the
resulting `ledger_entries` payout amount.

### 3.5 OCR review & confidence handling

1. Image uploaded → sent to OCR provider → returns per-cell text +
   confidence score for each detected hole-score cell, ideally also
   detecting which printed-card row belongs to which player (multi-
   player card) and the card's printed total per player if present.
2. Each detected score becomes a `hole_scores` row with
   `ocr_confidence` set; anything below a confidence threshold (literal
   number, e.g. 0.85 — pin this down empirically once a real OCR
   provider is chosen, don't leave it as a guess) is flagged in the
   review UI.
3. **The "confirm & submit" action is hard-blocked while the sum of
   entered holes doesn't match the card's printed total** (when a
   printed total was detected). This is a validation gate, not just a
   warning banner — there is no "accept anyway" path. If the
   discrepancy turns out to be a genuine scorer error on the physical
   card (not an OCR misread), the group resolves it themselves before
   submitting; the app's job is only to make sure whatever gets
   submitted is internally consistent, not to adjudicate paper
   arithmetic.
4. Any manual edit during review sets `was_corrected = true` and
   records `edited_by`/`edited_at` — this is the audit trail for score
   corrections, and applies equally to post-confirmation edits, not
   just the initial review.
5. If OCR fails outright (no text detected, provider error), the
   review screen falls back to a fully blank manual-entry grid rather
   than blocking the user.
6. **Conflicting submissions.** Before writing a new `hole_scores` row,
   check whether a confirmed score already exists for the same
   `event_id` + `hole_number` + (`user_id` or `event_team_id`) from a
   *different* source (e.g. an admin's scan vs. a player's manual
   entry). If so, do not silently overwrite: write both candidate
   values, create a `score_conflicts` row referencing both, and
   surface it in an admin-facing "resolve conflicts" queue. Standings/
   leaderboards should treat that hole as unresolved (excluded from
   totals, visibly marked) until an admin resolves it.

   **Resolution mechanics (previously underspecified — `resolved_by`/
   `resolved_at` existed but nothing recorded which candidate actually
   won).** When an admin picks the correct value:
   - `score_conflicts.winning_hole_score_id` is set to whichever of
     `source_a_hole_score_id` / `source_b_hole_score_id` the admin
     chose, and `status` flips to `'resolved'`.
   - The **losing** `hole_scores` row is never deleted (full audit
     trail is preserved — useful if a resolution itself ever needs to
     be questioned later) and never orphaned either. Instead it gets
     `is_superseded = true`, which every scoring query (leaderboards,
     points, skins, handicap) filters out alongside the existing
     `is_ghost` check. The winning row keeps `is_superseded = false`
     and participates normally from that point on.

   **Handicap staleness after resolution — resolved, not accepted
   (the gap as raised: does `handicap_history` go stale if it was
   computed from a now-superseded score?).** Rather than accepting
   staleness in v1, the fix is consistent with this project's existing
   bias toward correctness over convenience: resolving a conflict
   **re-runs the handicap engine** for the affected user+event,
   whenever a `handicap_history` row already exists for that
   `(league_id, user_id, event_id)` and the event has
   `counts_toward_handicap = true`. Because `handicap_history` already
   has a `UNIQUE (league_id, user_id, event_id)` constraint, this is a
   plain `ON CONFLICT ... DO UPDATE` upsert, not a special case — and
   because the `on_handicap_history_change` trigger (§ above) fires on
   `UPDATE` as well as `INSERT`, the resync to
   `league_memberships.league_handicap_index` happens automatically as
   a consequence, not as a second thing to remember to do.

   **`hole_scores` deliberately has no unique constraint on**
   **`(event_id, hole_number, user_id)`.** This is intentional, not an
   oversight — adding one would make it impossible to ever hold two
   candidate rows for the same hole at once, which is exactly the
   state needed while a conflict is open. Duplicate-prevention for the
   *normal* (non-conflicting) case is an application-layer check
   (look before you insert), not a database constraint.

### 3.6 Manual score entry, autosave & undo (v1 primary entry path)

**Who can enter scores (previously ambiguous — the hard rules said
"admin," the prose said "whichever group member," and they
disagreed).** Resolved as a per-league setting,
`leagues.score_entry_permission`:
- `'admins_only'` — only league admins can submit scores for any group.
- `'group_members_and_admins'` (default) — any player who is a member
  of that specific event's group can enter scores for their own group,
  in addition to admins, who can enter for any group. A player has no
  access to enter scores for a group they aren't part of.
This needs an explicit auth check on the entry screen: confirm the
requesting user is either a league admin, or appears in
`event_team_members` for one of the teams in this event's pairing,
before allowing writes to `hole_scores` for that event.

**Entry order — one player completed at a time, not one hole for
everyone at once.** Whoever is authorized to enter (per the setting
above) fills a player's row hole-by-hole via tap-to-select buttons
(1–10); after each tap, focus auto-advances to that same player's next
hole. Once a player's row is fully filled, focus jumps to the next
player's first hole. This mirrors filling in a physical scorecard
player by player, not hole by hole across the whole group.

**Scores above 10 (previously unanswered — a real gap, not a
deliberate cut).** The numpad shows buttons 1–10, but `strokes` is
checked `BETWEEN 1 AND 20` in the schema, and real (especially
high-handicap) rounds occasionally exceed 10 on a hole. The numpad
gets an 11th button, **"11+"**, which opens a small secondary
stepper bounded to 11–20 — same autosave-per-confirm behavior as every
other entry, same auto-advance to the next cell once confirmed. This
is a real, in-scope-for-v1 affordance, not a deferred feature; "not
built in v1" in an earlier draft was itself the gap, not a deliberate
scope decision.

**Autosave — every tap is a write, not a buffer.** Each numpad tap
immediately upserts one `hole_scores` row (no "save" step at the end).
This is the basis for two other behaviors:
- **Resuming a session is free.** If the admin closes the tab mid-
  round and reopens later, whatever was already tapped is already in
  the database; the screen just loads existing `hole_scores` for that
  event and resumes at the first unfilled cell.
- **Exiting the screen needs no confirmation dialog.** Because nothing
  is ever "unsaved," the page-level back button (see below) never
  needs an "are you sure you want to leave?" prompt. This is a general
  principle worth keeping for the rest of the app: don't add "are you
  sure" friction anywhere autosave already makes the answer "it
  doesn't matter, nothing is lost."

**Save-state tracking is required, not optional (Phase 5 finding).**
A golf course is the worst-case connectivity environment this app
will run in — weak or no cell signal is the norm, not the edge case.
Each cell needs a local state of `saved` / `pending` / `failed`, with
a visible indicator when a tap hasn't actually reached the server yet,
and an automatic retry queue rather than a fire-and-forget request.
"Looks saved on screen" must not silently mean "might not actually be
saved" — that gap is the single highest-severity technical risk
identified in the Phase 5 pass below.

**Retry specifics, confirmed (previously the requirement existed
without literal numbers — exactly the kind of gap the rest of this
doc tries not to leave):**
- Exponential backoff starting at **2 seconds**, doubling each retry
  (2s, 4s, 8s, 16s, 32s), capped at **5 attempts** total.
- After the 5th failed attempt, the cell flips to a persistent
  **`failed`** state — visually distinct from `pending` (e.g.
  `pending` = a small spinner/clock icon; `failed` = a red indicator)
  — with a manual "tap to retry" affordance that resets the backoff
  sequence from attempt 1.
- A `pending` cell automatically retries in the background without
  the user needing to do anything; a `failed` cell requires that
  manual tap — the distinction matters so the user knows whether to
  just wait or actually act.
- Reconnecting (regaining signal) should trigger an immediate retry of
  any `pending`/`failed` cells rather than waiting out the remaining
  backoff timer, where practical to detect.

**Two distinct "back" controls — do not conflate them:**
- **Page-level back** (top-left arrow): exits the entry screen
  entirely, returning to wherever the admin came from (event page,
  group list). No confirmation needed, per above.
- **Undo** (circular arrow near the numpad): steps back through *this
  session's* tap history only, one entry at a time, clearing whatever
  was just tapped. This undo stack is in-memory/session-local — it
  does not persist across a reload, and does not retroactively know
  about scores that were already saved before this session started
  (e.g. resumed holes from an earlier session are not undo-able, only
  what's been tapped in the current visit).
- The undo button is **hidden, not disabled, when there's nothing to
  undo** (e.g. right after resuming a session with no new taps yet).
  This is a deliberate choice, not an oversight — confirmed directly
  rather than defaulting to "always visible but greyed out."

**Tap-any-cell editing.** Any cell in the grid — filled or empty, past
or future — can be tapped directly to make it the active cell. This
single mechanism covers both "go back and correct a typo" and "skip
ahead to enter a score I already know, out of order." There's no
separate "edit mode."

**Front 9 / back 9 navigation.** For 18-hole events, the grid shows one
nine at a time with a chevron arrow to flip between them (rotates to
indicate direction). The OUT / IN / TOTAL summary table beneath the
grid is **not** scoped to whichever nine is currently displayed — it
always shows all three numbers for every player, recalculated live as
scores come in, the same way a physical scorecard's OUT/IN/TOTAL
columns work regardless of which half you're currently writing on.

**Round submission.** Tapping "Submit round" once every hole for every
player/team is filled writes a `round_submissions` row. This is
primarily a completion signal for the leaderboard — the actual score
data was already persisted hole-by-hole well before this point.
Submission does **not** lock the scores from further edits; correcting
a score after submission still goes through the same `was_corrected`/
`edited_by` audit trail as any other edit, and still runs the
conflict-detection rule from Phase 4 if a second source tries to
submit a value for an already-confirmed hole.

**The leaderboard's "finished" vs. "in progress" signal, confirmed
explicitly (the original Phase 2 mockup that established this isn't
included in these documents, so the rule needs to be stated plainly
here, not just referenced):** a player/team is **"finished"** for
leaderboard purposes if and only if a `round_submissions` row exists
for them for that event. No row → "in progress," regardless of how
many individual `hole_scores` rows already exist. This means a player
could have all 18 holes entered and still show as "in progress" until
someone actually taps "Submit round" — that's intentional, not a bug;
submission is the explicit signal, hole-count completeness is not used
as an implicit substitute for it.

**How to query "finished" state per format** (follows directly from the
`round_submissions` write pattern — different from `hole_scores`, which
sets both columns for `best_ball`/`team_stroke`):
- `individual_stroke`, `best_ball`, `team_stroke`: check for a row
  where `user_id = :playerId` — one row per player regardless of
  format.
- `scramble`: check for a row where `event_team_id = :teamId` — one
  row per team.

The partial unique indexes on `round_submissions`
(`round_submissions_user_unique` on `user_id`, `round_submissions_team_unique`
on `event_team_id`) enforce exactly this: for individual-ball formats,
the second player on a `best_ball` team can submit their own row
without conflicting with the first player's, because each row is keyed
by a different `user_id`. For scramble, only one team-level submission
row can exist per event.

**Scramble score entry (previously unaddressed — the individual-
player grid this whole section describes doesn't fit a format with
only one shared score per hole).** Resolved by reuse, not a new
component: the exact same tap-to-advance grid, autosave, undo,
tap-any-cell-to-edit, front-9/back-9 navigation, and OUT/IN/TOTAL
display — just fed **one row instead of one row per player**, since a
scramble team only ever has a single shared score per hole. Writes go
to `hole_scores` keyed by `event_team_id` rather than `user_id` (per
the existing schema — this was already the data model, just not the
UI). The team's member names (e.g. "Mark & Dave") are shown as static
header context above the grid for orientation, even though they don't
affect entry — there's nothing to select or attribute per-player,
since the score genuinely belongs to the team, not to any individual.

---

## 4. Configuration surface (per-league / per-event)

Captured explicitly so none of this is "decide later, in the code":

| Setting | Scope | Values |
|---|---|---|
| Team size | event | integer ≥ 1 |
| Format | event | individual_stroke / team_stroke / scramble / best_ball |
| Team stroke basis | event, only when format = team_stroke | combined (default) / matched |
| Counts toward handicap | event | boolean, admin-set (always false in practice for scramble) |
| Sub scoring rule | event (UI pre-fills from prior event, see note above) | counts_for_sub / counts_for_absent |
| Ghost rule | event (UI pre-fills from prior event, see note above) | fixed_penalty / short_handed |
| Ghost penalty formula | event, only when ghost_rule = fixed_penalty | double_par / net_double_bogey / custom_value |
| Short-handed points rule | event, only when ghost_rule = short_handed | score_stands_no_penalty / forfeit_missing_slot |
| Team no-show rule | event (UI pre-fills from prior event, see note above) | forfeit_full_points / voided |
| Skins enabled / basis / buy-in / tie rule | event | basis includes gross / net / both / team |
| Points scoring basis | event | gross / net, independent of skins basis, defaults to net |
| Holes played | event | 9 / 18 |
| Roster contact info visibility | league | all_members / admins_only |
| Score entry permission | league | admins_only / group_members_and_admins |
| Points rule version | event | default: per_hole_1_0.5_0 (1/0.5/0 per hole) |
| Handicap admin override | league membership | manual_override_value, set/cleared by an admin at any time |
| Tee time start / interval | event | admin-set, default interval 8 minutes |

---

## 5. Phase 5 — risk pass

A dedicated pass across four lenses, run deliberately rather than
relying on risks to surface on their own. Severity is rated honestly —
most of this app carries genuinely low risk (no payments processed, no
sensitive personal data, no health information beyond a golf
handicap), so the energy below is weighted toward the technical and
UX risks, which are the real blockers.

### 5.1 Privacy

| Risk | Severity | Notes / mitigation |
|---|---|---|
| What personal data exists | Low | Name, email, optional phone, golf scores/handicap, optional photo (deferred with OCR). No SSNs, no payment instruments, no health data. |
| Roster contact info visibility | Resolved | Per-league setting (`leagues.roster_contact_visibility`): admins can choose whether phone/email is visible to all league members or to admins only. Not a fixed global rule. |
| League visibility (public vs private) | Resolved | Standings and roster are **publicly viewable without an account** (matches how LeagueGolfer itself behaves — useful for a league's own website/sharing). **Joining a league as a member still always requires an invite** — public visibility applies to read-only viewing, never to membership or score entry. This is a fixed platform behavior, not a per-league toggle. |
| Minors in a league | Low–Medium | Junior players are plausible in a casual league. No specific design changes required for v1 (no marketing to minors, no chat/messaging surface), but avoid collecting anything beyond name/score for any player who might be a minor, and don't expose contact info for them by default. |
| Future OCR images | Medium (deferred) | When OCR ships, a scorecard photo is a photo of a tabletop/hand — low sensitivity, but still real image data tied to a specific event/date. Decide a retention policy (e.g. delete the source image automatically once OCR is reviewed and confirmed) rather than keeping it indefinitely by default. |

### 5.2 Technical

| Risk | Severity | Notes / mitigation |
|---|---|---|
| **Poor/no cell signal at the course during live score entry** | **High** | This is the single most realistic failure mode for the app's core feature. Autosave writes are network calls; if one fails silently, the admin believes a hole is saved when it isn't. **Mitigation required before launch, not optional:** the client must track each cell's save state locally (saved / pending / failed) and show a visible "not saved, will retry" state rather than assuming success — an optimistic-UI-with-retry-queue pattern, not fire-and-forget. |
| Free-tier infrastructure limits as adoption grows | Medium | Since this is multi-tenant and free, usage isn't bounded to one league. Postgres connection limits, auth provider user caps, and bandwidth could all be hit by free-tier services if multiple leagues sign up. No action needed at current scale, but worth monitoring usage and having a plan (e.g. a paid tier funded by a small one-time/annual fee, well below what LeagueGolfer charges) before this becomes a hard outage. |
| Round-robin scheduler edge cases | Medium | Very small leagues (2–3 teams), byes for odd team counts, and the "format change resets rotation memory" rule (Phase 4) all need explicit test cases — these are correctness bugs that erode trust in fairness, not security issues. |
| Concurrent edits to an *already-confirmed* score | Low–Medium | Narrower than the Phase 4 source-conflict case: two people editing the same already-saved cell at the same instant. Last-write-wins is an acceptable default given this is a low-stakes social app, but the `was_corrected`/`edited_at` audit trail at least makes it visible after the fact. |
| Handicap/points calculation bugs | Low | No financial stakes beyond informal skins money, but credibility matters in a league context. Mitigation is straightforward: the real LeagueGolfer screenshots we collected are usable as test fixtures — known inputs with known correct outputs. |

### 5.3 Platform

| Risk | Severity | Notes / mitigation |
|---|---|---|
| App store review, when the native app eventually ships | Medium | Apple and Google both scrutinize anything resembling real-money wagering facilitation. The Skins/Treasury ledger tracks buy-ins and payouts even though no real payment ever moves through the app — that distinction may not be obvious to an app reviewer at a glance. **Worth addressing proactively in the native app's store listing/description** (clearly framed as informal score-keeping among friends, not a betting platform) rather than discovering this during rejection. Not a v1 concern, since v1 is web-only and not subject to app store review — but worth remembering when "native app eventually" gets revisited. |
| Web-only v1 has no platform review risk | Low | Noted for completeness — this is the main reason staying web-first for now is low-risk, separate from the cost reasoning discussed earlier. |

### 5.4 UX

| Risk | Severity | Notes / mitigation |
|---|---|---|
| Outdoor readability | Medium | Bright sunlight and screen glare are the normal operating environment for this app (a golf course). Color-coded badges (amber confidence flags, info-blue sub tags) need to be checked for contrast in direct sunlight, not just on an indoor screen. |
| Touch targets for real-world conditions | Medium | Numpad buttons and grid cells should meet a real minimum touch-target size (commonly ~44px) given gloved hands, sweaty fingers, or simply walking-and-tapping — tighter than what looks fine in a desktop mockup review. |
| Two distinct "back" controls | Low–Medium | Deliberately designed this way (Phase 4 log), but worth a real round of user testing before assuming it's intuitive — "back means undo" is a reasonable wrong guess for a first-time user. |
| Per-event configurability sprawl | Medium | Format, team size, sub rule, ghost rule, skins basis, no-show rule — all configurable per event is powerful but also a lot for an admin to get right every week. Mitigation already largely in place: settings inherit from league-level defaults, and an admin only needs to touch an override when something's genuinely different that week (e.g. the scramble week). |
| Unresolved score conflicts going stale | Medium | A flagged conflict (Phase 4) that sits unresolved silently excludes that hole from standings indefinitely. Needs a visible admin-facing badge/count, not just a queue someone has to remember to check. |
| Over-trust in calculated numbers | Low | Handicap and points are computed, not estimated — genuine bugs aside, the bigger risk is someone disputing a number they don't understand the basis for. The tap-to-expand points breakdown (season standings mockup) already mitigates this by showing the "why," not just the "what." |

---

## 6. Phase 4 — pressure-test log

Decisions made by walking through real-world scenarios before coding,
per the design methodology. Each of these is now reflected in the
sections above; listed here as a record of *why*, not just *what*:

| Scenario | Resolution |
|---|---|
| A whole team no-shows for an event | Configurable per league/event: forfeit full points to the opponent, or void the pairing entirely. `events.team_no_show_rule`. |
| Skins during a scramble week | Configurable per event: run as team-vs-team (`skins_basis = 'team'`), or admin disables skins for that event. |
| Admin's scan and a player's manual entry conflict on the same hole | Never silently overwritten. Both values kept, flagged via `score_conflicts`, excluded from standings until an admin resolves it. |
| Scramble team handicap/net scoring | No allowance formula built. Scramble events default to `counts_toward_handicap = false`; gross score stands alone. |
| Printed-total mismatch that's a real scorer error, not OCR | No override. Submission is hard-blocked until the entered holes sum to the printed total; the group resolves any paper-side disagreement themselves before submitting. |
| Undo button visibility when there's nothing to undo | Hidden, not disabled-but-visible. Confirmed directly rather than defaulted, after raising the discoverability tradeoff. |
