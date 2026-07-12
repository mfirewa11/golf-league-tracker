# Technical Reference — Golf League App

> Companion to `architecture.md` (the narrative "why"). This document
> is the "what": real schema, literal config values, and pseudocode —
> meant to be copied from, not paraphrased from.

---

## 1. Schema (Postgres DDL)

```sql
-- ============================================================
-- CORE IDENTITY & LEAGUE STRUCTURE
-- ============================================================

-- `users` is NOT where credentials live — Supabase Auth owns
-- credentials in its own `auth.users` table. `public.users` is a
-- profile table whose primary key IS the Supabase auth user's id
-- (auth.uid()), kept in sync via a trigger on signup. There is no
-- password_hash column here; an earlier draft had one, which was a
-- real mismatch with how Supabase Auth actually works.
CREATE TABLE users (
  id              UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email           TEXT UNIQUE NOT NULL,
  phone           TEXT,                       -- nullable; captured post-signup via profile settings, not at signup itself
  display_name    TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Auto-create a public.users row whenever Supabase Auth creates a new
-- auth.users row (email/password signup or magic link, either path).
CREATE OR REPLACE FUNCTION handle_new_auth_user()
RETURNS TRIGGER
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
BEGIN
  INSERT INTO public.users (id, email, display_name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'display_name', NEW.email)
  );
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();

CREATE TABLE leagues (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                        TEXT NOT NULL,
  created_by                  UUID NOT NULL REFERENCES users(id),
  settings                    JSONB NOT NULL DEFAULT '{}',
  roster_contact_visibility   TEXT NOT NULL DEFAULT 'admins_only'
                                CHECK (roster_contact_visibility IN ('all_members','admins_only')),
  score_entry_permission      TEXT NOT NULL DEFAULT 'group_members_and_admins'
                                CHECK (score_entry_permission IN ('admins_only','group_members_and_admins')),
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE league_memberships (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id               UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id                 UUID NOT NULL REFERENCES users(id),
  role                    TEXT NOT NULL CHECK (role IN ('admin','player','sub_only')),
  league_handicap_index   NUMERIC(4,1),
  handicap_status         TEXT NOT NULL DEFAULT 'provisional'
                            CHECK (handicap_status IN ('provisional','official','admin_assigned')),
  manual_override_value   NUMERIC(4,1),
  manual_override_by      UUID REFERENCES users(id),
  manual_override_at      TIMESTAMPTZ,
  joined_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (league_id, user_id)
);

-- A real gap in earlier drafts: "joining requires an invite" was
-- stated as policy but had no table. Supports both delivery methods
-- per invite (confirmed: admin's choice each time, not a global
-- setting) — a token always exists for a shareable link; invited_email
-- is optional and, when present, means the app should also send an
-- email containing that link (no separate "delivery method" enum
-- needed — presence of invited_email IS the signal).
--
-- Confirmed provider: Resend (free tier, 100/day), not Supabase's
-- built-in emailer — chosen specifically over the 3/hour Supabase
-- free-tier limit, which would be a real constraint the moment a
-- handful of invites go out close together. This is the app sending
-- its own transactional email via the Resend API from a Route
-- Handler when invited_email IS NOT NULL — separate and independent
-- from Supabase Auth's own magic-link emails, which Supabase still
-- sends internally regardless of this choice.
CREATE TABLE league_invites (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id      UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  invited_by     UUID NOT NULL REFERENCES users(id),
  invited_email  TEXT,                       -- nullable: null = link/code only, no email sent
  role           TEXT NOT NULL DEFAULT 'player'
                   CHECK (role IN ('admin','player','sub_only')),
  token          TEXT NOT NULL UNIQUE,        -- the shareable link/code
  status         TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending','accepted','revoked','expired')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '14 days'),
  accepted_at    TIMESTAMPTZ,
  accepted_by    UUID REFERENCES users(id)
);

CREATE TABLE seasons (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id   UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  start_date  DATE NOT NULL,
  end_date    DATE
);

CREATE TABLE season_teams (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id     UUID NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  team_number   INTEGER NOT NULL,
  name          TEXT,
  UNIQUE (season_id, team_number)
);

-- A real gap, not a deliberate looseness: UNIQUE (season_team_id, user_id)
-- only prevents being listed twice on the SAME team — it does nothing to
-- stop a player appearing on Team 1 AND Team 2 in the same season, which
-- is nonsensical (a player has one team per season, not several).
-- Consistent with this design's existing bias toward DB-enforced
-- correctness (RLS, the conditional CHECK constraints on events, etc.),
-- this is enforced here too, not left to "probably fine at the app
-- layer." season_id is denormalized onto this table specifically to make
-- a UNIQUE (season_id, user_id) constraint possible — Postgres can't
-- UNIQUE across a join, so the redundant column is the standard way to
-- get there. A trigger keeps it in sync so the app never has to set it
-- correctly by hand (and can't get it wrong).
CREATE TABLE season_team_members (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_team_id  UUID NOT NULL REFERENCES season_teams(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id),
  season_id       UUID NOT NULL REFERENCES seasons(id),   -- denormalized, trigger-populated, never set directly by the app
  UNIQUE (season_team_id, user_id),
  UNIQUE (season_id, user_id)   -- enforces "at most one team per season per user"
);

CREATE OR REPLACE FUNCTION sync_season_team_member_season_id()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  SELECT season_id INTO NEW.season_id
  FROM season_teams WHERE id = NEW.season_team_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_season_team_member_insert
  BEFORE INSERT OR UPDATE ON season_team_members
  FOR EACH ROW EXECUTE FUNCTION sync_season_team_member_season_id();

-- ============================================================
-- COURSES
-- ============================================================

-- "Portfolio" model (resolved after design discussion — an earlier
-- draft had created_by nullable to imply shared/global courses, which
-- left an unanswered "who can edit a shared record" problem). Every
-- course belongs to exactly one admin's portfolio. Any admin can
-- create a course; only its creator can edit or delete it. Other
-- league members get READ access via the RLS policy below (scoped to
-- courses actually used by an event in a league they belong to), not
-- write access. A future searchable/curated course catalog can be
-- added later purely additively — "importing" a catalog course would
-- just create a new courses row owned by the importing admin, never
-- a shared mutable record, so no migration is needed to support it
-- when it's built.
CREATE TABLE courses (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  created_by  UUID NOT NULL REFERENCES users(id)
);

-- course_rating/slope_rating are the 18-hole values. front9/back9
-- ratings are SEPARATE real numbers in golf (a course's front and
-- back nines almost always have different difficulty), not half of
-- the 18-hole rating — needed for accurate 9-hole differentials
-- (architecture.md §3.2). Nullable because a dedicated 9-hole course
-- (course_holes only has 9 rows for this tee) just uses
-- course_rating/slope_rating directly — there's no "other nine" to
-- separately rate.
CREATE TABLE course_tees (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id             UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name                  TEXT NOT NULL,            -- e.g. "White", "Blue"
  course_rating         NUMERIC(4,1) NOT NULL,    -- 18-hole rating
  slope_rating          INTEGER NOT NULL,          -- 18-hole slope
  front9_course_rating  NUMERIC(4,1),              -- nullable; required only for 18-hole tees that ever host 9-hole events
  front9_slope_rating   INTEGER,
  back9_course_rating   NUMERIC(4,1),
  back9_slope_rating    INTEGER
);

CREATE TABLE course_holes (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_tee_id   UUID NOT NULL REFERENCES course_tees(id) ON DELETE CASCADE,
  hole_number     INTEGER NOT NULL CHECK (hole_number BETWEEN 1 AND 18),
  par             INTEGER NOT NULL CHECK (par BETWEEN 3 AND 6),
  stroke_index    INTEGER NOT NULL CHECK (stroke_index BETWEEN 1 AND 18),
  UNIQUE (course_tee_id, hole_number),
  UNIQUE (course_tee_id, stroke_index)
);

-- ============================================================
-- EVENTS
-- ============================================================

CREATE TABLE events (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id                   UUID NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  event_number                INTEGER NOT NULL,
  date                        DATE NOT NULL,
  course_tee_id               UUID NOT NULL REFERENCES course_tees(id),
  holes_played                INTEGER NOT NULL CHECK (holes_played IN (9, 18)),
  start_hole                  INTEGER NOT NULL DEFAULT 1 CHECK (start_hole IN (1, 10)),
                                -- only meaningful when holes_played = 9: which nine is in
                                -- play (1 = front, 10 = back) on an 18-hole tee. Always 1
                                -- for holes_played = 18, and trivially 1 for a dedicated
                                -- 9-hole tee (course_holes only has 9 rows for it anyway).
  format                      TEXT NOT NULL
                                CHECK (format IN ('individual_stroke','team_stroke','scramble','best_ball')),
  team_size                   INTEGER NOT NULL DEFAULT 1 CHECK (team_size >= 1),
  team_stroke_basis           TEXT NOT NULL DEFAULT 'combined'
                                CHECK (team_stroke_basis IN ('combined','matched')),
                                -- only meaningful when format = 'team_stroke'; see
                                -- architecture.md §3.3 for the two algorithms
  counts_toward_handicap      BOOLEAN NOT NULL DEFAULT true,
  sub_scoring_rule            TEXT NOT NULL DEFAULT 'counts_for_sub'
                                CHECK (sub_scoring_rule IN ('counts_for_sub','counts_for_absent')),
  ghost_rule                  TEXT NOT NULL DEFAULT 'fixed_penalty'
                                CHECK (ghost_rule IN ('fixed_penalty','short_handed')),
  ghost_penalty_formula        TEXT
                                CHECK (ghost_penalty_formula IN ('double_par','net_double_bogey','custom_value')),
  ghost_penalty_custom_value   INTEGER,
  short_handed_points_rule    TEXT NOT NULL DEFAULT 'score_stands_no_penalty'
                                CHECK (short_handed_points_rule IN ('score_stands_no_penalty','forfeit_missing_slot')),
                                -- only meaningful when ghost_rule = 'short_handed'
  team_no_show_rule           TEXT NOT NULL DEFAULT 'forfeit_full_points'
                                CHECK (team_no_show_rule IN ('forfeit_full_points','voided')),
  skins_enabled                BOOLEAN NOT NULL DEFAULT false,
  skins_buyin_amount           NUMERIC(8,2),
  skins_basis                  TEXT CHECK (skins_basis IN ('gross','net','both','team')),
  skins_tie_rule                TEXT CHECK (skins_tie_rule IN ('void_hole','carry_over')),
  points_scoring_basis          TEXT NOT NULL DEFAULT 'net'
                                CHECK (points_scoring_basis IN ('gross','net')),
  points_rule_version          TEXT NOT NULL DEFAULT 'per_hole_1_0.5_0',
  tee_time_start               TIME NOT NULL,
  tee_time_interval_minutes    INTEGER NOT NULL DEFAULT 8,
  UNIQUE (season_id, event_number),
  -- Conditionally-required fields, enforced at the database, not just
  -- the app layer (the same reasoning the architecture doc already
  -- applies to multi-tenant isolation — a real gap Claude Code caught
  -- here, since these were previously enforced by convention only).
  CHECK (ghost_rule != 'fixed_penalty' OR ghost_penalty_formula IS NOT NULL),
  CHECK (ghost_penalty_formula != 'custom_value' OR ghost_penalty_custom_value IS NOT NULL),
  CHECK (NOT skins_enabled OR skins_basis IS NOT NULL),
  CHECK (NOT skins_enabled OR skins_tie_rule IS NOT NULL),
  CHECK (NOT skins_enabled OR skins_buyin_amount IS NOT NULL),
  -- An 18-hole event saved with start_hole = 10 would be nonsensical
  -- (there's no "back nine of the back nine") — previously possible
  -- to save despite being meaningless. start_hole only has real
  -- choice when holes_played = 9.
  CHECK (holes_played = 9 OR start_hole = 1),
  -- Resolved by prevention, not a silent skip in the handicap engine.
  -- Scramble has no individual score to feed handicap_history (it's a
  -- shared team score) — rather than letting an admin check
  -- counts_toward_handicap=true on a scramble event and have the
  -- engine quietly do nothing (confusing: no error, nothing happens,
  -- looks like a bug), this combination is simply impossible to save.
  CHECK (format != 'scramble' OR counts_toward_handicap = false)
);

CREATE TABLE event_teams (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  season_team_id   UUID REFERENCES season_teams(id),   -- null if ad-hoc (e.g. one-off scramble grouping)
  no_show          BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE event_team_members (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_team_id    UUID NOT NULL REFERENCES event_teams(id) ON DELETE CASCADE,
  user_id          UUID NOT NULL REFERENCES users(id),
  is_sub           BOOLEAN NOT NULL DEFAULT false,
  sub_for_user_id  UUID REFERENCES users(id)
);

CREATE TABLE event_pairings (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id             UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_a_id            UUID NOT NULL REFERENCES event_teams(id),
  team_b_id            UUID REFERENCES event_teams(id),   -- null = a bye (odd team count, applies to every format); hard rule 59
  tee_time             TIME NOT NULL,
  tee_time_slot_index  INTEGER NOT NULL,
  locked               BOOLEAN NOT NULL DEFAULT false      -- survives schedule regeneration
);

-- ============================================================
-- SCORES
-- ============================================================

-- Deferred feature (not built in v1) — included now so adding OCR
-- later is additive, not a migration. See architecture.md V1 scope note.
CREATE TABLE scorecard_scans (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id     UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  image_url    TEXT NOT NULL,
  uploaded_by  UUID NOT NULL REFERENCES users(id),
  ocr_status   TEXT NOT NULL DEFAULT 'pending'
                 CHECK (ocr_status IN ('pending','reviewed','failed')),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE hole_scores (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id            UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  scorecard_scan_id   UUID REFERENCES scorecard_scans(id),   -- null for v1 manual entry
  user_id             UUID REFERENCES users(id),              -- set for individual_stroke, best_ball, team_stroke (who played); NULL for scramble only
  event_team_id       UUID REFERENCES event_teams(id),        -- set for scramble (only); also set alongside user_id for best_ball/team_stroke
  hole_number         INTEGER NOT NULL CHECK (hole_number BETWEEN 1 AND 18),
  strokes             INTEGER NOT NULL CHECK (strokes BETWEEN 1 AND 20),
  is_ghost            BOOLEAN NOT NULL DEFAULT false,         -- true for ghost_rule = 'fixed_penalty' assigned scores
  is_superseded       BOOLEAN NOT NULL DEFAULT false,         -- true on the LOSING row once a score_conflicts entry resolves; never deleted (audit trail), but excluded from all scoring queries
  ocr_confidence      NUMERIC(3,2),    -- null when manually entered (always, in v1)
  was_corrected       BOOLEAN NOT NULL DEFAULT false,
  edited_by           UUID REFERENCES users(id),
  edited_at           TIMESTAMPTZ,
  CHECK (user_id IS NOT NULL OR event_team_id IS NOT NULL)
);

-- Note: unlike hole_scores (where best_ball/team_stroke rows set BOTH
-- user_id and event_team_id), round_submissions follows the simpler
-- exclusive pattern — exactly one of the two is set per row, always:
--   individual_stroke / best_ball / team_stroke -> user_id only (one row per player)
--   scramble                                    -> event_team_id only (one row per team)
-- This makes the leaderboard "finished" check simple and unambiguous,
-- and allows the partial unique indexes below to work correctly —
-- two players on the same best_ball team can each submit without
-- conflicting, since each row has a different user_id.
CREATE TABLE round_submissions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id        UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id         UUID REFERENCES users(id),
  event_team_id   UUID REFERENCES event_teams(id),
  submitted_by    UUID NOT NULL REFERENCES users(id),
  submitted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (user_id IS NOT NULL OR event_team_id IS NOT NULL)
);

-- Prevent duplicate submissions: a given user's round, or a given
-- team's round, can only be submitted once per event. Partial unique
-- indexes (not a table-level UNIQUE) because exactly one of
-- user_id/event_team_id is set per row (see the write-pattern note
-- above — unlike hole_scores, never both at once here).
CREATE UNIQUE INDEX round_submissions_user_unique
  ON round_submissions (event_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX round_submissions_team_unique
  ON round_submissions (event_id, event_team_id) WHERE event_team_id IS NOT NULL;

CREATE TABLE score_conflicts (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id                 UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  hole_number              INTEGER NOT NULL,
  user_id                  UUID REFERENCES users(id),
  event_team_id            UUID REFERENCES event_teams(id),
  source_a_hole_score_id   UUID NOT NULL REFERENCES hole_scores(id),
  source_b_hole_score_id   UUID NOT NULL REFERENCES hole_scores(id),
  winning_hole_score_id    UUID REFERENCES hole_scores(id),   -- null until resolved; must equal source_a or source_b
  status                   TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolved_by              UUID REFERENCES users(id),
  resolved_at              TIMESTAMPTZ,
  CHECK (
    status = 'open'
    OR winning_hole_score_id IN (source_a_hole_score_id, source_b_hole_score_id)
  ),
  -- hole_scores has this same discrimination constraint; score_conflicts
  -- tracks conflicts over the same individual-or-team distinction and
  -- was missing the matching constraint — an inconsistency, not a
  -- deliberate difference.
  CHECK (user_id IS NOT NULL OR event_team_id IS NOT NULL)
);

CREATE TABLE handicap_history (
  id                          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id                   UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id                     UUID NOT NULL REFERENCES users(id),
  event_id                    UUID NOT NULL REFERENCES events(id),
  gross_score                 INTEGER NOT NULL,
  adjusted_gross_score        INTEGER NOT NULL,
  course_rating               NUMERIC(4,1) NOT NULL,
  slope_rating                INTEGER NOT NULL,
  differential                NUMERIC(5,2) NOT NULL,
  counted_toward_handicap     BOOLEAN NOT NULL,
  resulting_handicap_index    NUMERIC(4,1) NOT NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (league_id, user_id, event_id)
);

-- ============================================================
-- HANDICAP SYNC: handicap_history -> league_memberships
-- ============================================================
-- A real gap in earlier drafts: handicap_history.resulting_handicap_index
-- is written per round, but nothing described how the "live" number
-- everyone actually reads (league_memberships.league_handicap_index —
-- used by the roster, the score entry screen's net-score allocation,
-- and assertCanEnterScores) stays in sync with it. Resolved via a
-- trigger, consistent with this project's existing bias toward
-- DB-enforced correctness over app-layer convention (same reasoning
-- as RLS and the conditional CHECK constraints elsewhere).
--
-- league_memberships.league_handicap_index is ALWAYS the single
-- number every consumer should read — no caller needs to branch on
-- handicap_status to decide whether to read league_handicap_index or
-- manual_override_value separately. When an admin sets an override,
-- the override value is copied into league_handicap_index immediately
-- (see the admin-action SQL below). The trigger below only ever
-- updates league_handicap_index when handicap_status is NOT
-- 'admin_assigned' — so an active override is never silently
-- clobbered by a new round being recorded. The computed value keeps
-- accumulating underneath via handicap_history regardless of whether
-- an override is active, which is what lets removing the override
-- later reveal an up-to-date number rather than a stale one.

CREATE OR REPLACE FUNCTION recompute_league_handicap(p_league_id UUID, p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_status TEXT;
  v_qualifying_count INTEGER;
  v_computed_index NUMERIC(4,1);
BEGIN
  SELECT handicap_status INTO v_status
    FROM league_memberships
    WHERE league_id = p_league_id AND user_id = p_user_id;

  -- Never overwrite an active admin override from here. The override
  -- stays exactly as the admin set it until they explicitly clear it
  -- (see clear_handicap_override below).
  IF v_status = 'admin_assigned' THEN
    RETURN;
  END IF;

  SELECT COUNT(*) INTO v_qualifying_count
    FROM handicap_history
    WHERE league_id = p_league_id AND user_id = p_user_id
      AND counted_toward_handicap = true;

  -- Best 8 of last 20 qualifying differentials, averaged, x 0.96 —
  -- same WHS formula as architecture.md §3.2 / technical-reference.md §5.
  -- NOTE: this needs three nesting layers, not two — an earlier draft
  -- mixed AVG() with an ORDER BY/LIMIT at the same SELECT level, which
  -- is invalid (you can't combine a window-style ORDER BY/LIMIT with
  -- an aggregate on the same level). Caught before it shipped.
  SELECT ROUND(AVG(differential) * 0.96, 1) INTO v_computed_index
  FROM (
    SELECT differential
    FROM (
      SELECT differential
      FROM handicap_history
      WHERE league_id = p_league_id AND user_id = p_user_id
        AND counted_toward_handicap = true
      ORDER BY created_at DESC
      LIMIT 20
    ) recent20
    ORDER BY differential ASC
    LIMIT 8
  ) best8;

  UPDATE league_memberships
  SET league_handicap_index = v_computed_index,
      handicap_status = CASE
        WHEN v_qualifying_count >= 3 THEN 'official'
        ELSE 'provisional'
      END
  WHERE league_id = p_league_id AND user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION trigger_recompute_league_handicap()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM recompute_league_handicap(NEW.league_id, NEW.user_id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_handicap_history_change
  AFTER INSERT OR UPDATE ON handicap_history
  FOR EACH ROW EXECUTE FUNCTION trigger_recompute_league_handicap();

-- Admin-action SQL (called from the Route Handler that sets/clears an
-- override — not a trigger, since this is an explicit admin action,
-- not a side effect of a round being recorded):

-- Setting an override:
--   UPDATE league_memberships
--   SET manual_override_value = :value,
--       league_handicap_index = :value,
--       handicap_status = 'admin_assigned',
--       manual_override_by = :adminUserId,
--       manual_override_at = now()
--   WHERE league_id = :leagueId AND user_id = :userId;

-- Clearing an override (status must flip BEFORE recomputing, so the
-- function above doesn't see 'admin_assigned' and skip the update):
--   UPDATE league_memberships
--   SET manual_override_value = NULL,
--       manual_override_by = NULL,
--       manual_override_at = NULL,
--       handicap_status = 'provisional'  -- recompute_league_handicap will correct this to 'official' if warranted
--   WHERE league_id = :leagueId AND user_id = :userId;
--   -- then:
--   SELECT recompute_league_handicap(:leagueId, :userId);

-- Holds at most one unmatched 9-hole differential per player per
-- league at a time, per the simplified combining procedure in
-- architecture.md §3.2. A real gap in an earlier draft: the
-- process9HoleRound pseudocode referenced this state without anywhere
-- to store it.
CREATE TABLE pending_nine_hole_differentials (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id     UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES users(id),
  event_id      UUID NOT NULL REFERENCES events(id),   -- the 9-hole event this differential came from
  differential  NUMERIC(5,2) NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (league_id, user_id)   -- enforces "at most one pending" directly in the schema
);

-- ============================================================
-- SKINS & TREASURY
-- ============================================================

CREATE TABLE skins_results (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  hole_number      INTEGER NOT NULL,
  -- Intentionally no 'both' here (unlike events.skins_basis). 'both' is an
  -- event-level trigger meaning "run the engine twice" — each individual
  -- result row is always tagged with the single basis it was computed
  -- under. Do not add 'both' to this CHECK; it would be a logic error,
  -- not a missing value.
  basis            TEXT NOT NULL CHECK (basis IN ('gross','net','team')),
  winning_user_id  UUID REFERENCES users(id),         -- null if voided/tied
  winning_team_id  UUID REFERENCES event_teams(id),   -- set when basis = 'team'
  carried_over     BOOLEAN NOT NULL DEFAULT false,
  -- A real gap: `carried_over` alone can't tell the engine HOW MANY
  -- consecutive holes rolled into a pot once it's finally won (e.g.
  -- holes 3 and 4 tie, hole 5 wins outright — the winner is owed 3x
  -- skins_buyin_amount, not 1x). Without this, the only alternative
  -- is a backward walk counting consecutive prior carried_over=true
  -- rows at payout time — fragile and easy to get wrong with ties at
  -- the very start/end of a round. Storing the running count directly
  -- (computed sequentially as the engine already processes holes in
  -- order, per liveScoreRows) is simpler and the literal source of
  -- truth for the payout multiplier.
  --
  -- Meaning depends on `carried_over`:
  --   carried_over = true  -> count of consecutive holes (including
  --                           this one) that have rolled WITHOUT a
  --                           winner yet
  --   carried_over = false -> count of additional pots from prior
  --                           carried holes included in THIS win's
  --                           payout (0 if no prior hole was carried)
  carry_over_count INTEGER NOT NULL DEFAULT 0 CHECK (carry_over_count >= 0),
  -- Without this, an idempotent recalculation of the skins engine
  -- (e.g. re-run after a late score correction) could double-insert
  -- a result for the same hole+basis instead of updating it. At most
  -- one result per hole per basis, full stop — 'both' producing two
  -- rows for the same hole is exactly two DIFFERENT basis values
  -- ('gross' and 'net'), so this constraint doesn't conflict with
  -- that case.
  UNIQUE (event_id, hole_number, basis)
);

CREATE TABLE ledger_entries (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id   UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id),
  event_id    UUID REFERENCES events(id),    -- null for season-level dues etc.
  type        TEXT NOT NULL CHECK (type IN ('dues_in','skins_payout','adjustment')),
  amount      NUMERIC(8,2) NOT NULL,
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### Starter indexes (recommended, not blocking)

Postgres auto-indexes primary keys and `UNIQUE` constraints, but not
plain foreign key columns. Not required to ship v1, but cheap to add
now and avoids real pain once a league has a season's worth of data:

```sql
CREATE INDEX idx_hole_scores_event ON hole_scores(event_id);
CREATE INDEX idx_hole_scores_user ON hole_scores(user_id);
CREATE INDEX idx_hole_scores_team ON hole_scores(event_team_id);
CREATE INDEX idx_league_memberships_league ON league_memberships(league_id);
CREATE INDEX idx_league_memberships_user ON league_memberships(user_id);
CREATE INDEX idx_events_season ON events(season_id);
CREATE INDEX idx_handicap_history_user_league ON handicap_history(user_id, league_id);
CREATE INDEX idx_event_pairings_event ON event_pairings(event_id);
CREATE INDEX idx_league_invites_league ON league_invites(league_id);
CREATE INDEX idx_league_invites_token ON league_invites(token);
CREATE INDEX idx_courses_created_by ON courses(created_by);
CREATE INDEX idx_score_conflicts_event ON score_conflicts(event_id);
```

---

## 2. Row-Level Security (illustrative policy pattern)

Enable RLS on every league-scoped table and gate access through
`league_memberships`. Example for `hole_scores` (others follow the
same shape — join up to `events → seasons → league_id`, then check
membership):

```sql
ALTER TABLE hole_scores ENABLE ROW LEVEL SECURITY;

CREATE POLICY hole_scores_member_access ON hole_scores
  USING (
    EXISTS (
      SELECT 1
      FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = hole_scores.event_id
        AND lm.user_id = auth.uid()
    )
  );
```

### `courses` — a genuinely different shape (owner-write, participant-read)

Unlike the league-scoped tables above, `courses` isn't owned by a
league at all — it's owned by the admin who created it (the
"portfolio" model). Two separate policies: full access for the
creator, read-only for anyone who actually plays a round there via
some league they belong to.

```sql
ALTER TABLE courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_tees ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_holes ENABLE ROW LEVEL SECURITY;

CREATE POLICY courses_owner_full_access ON courses
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

CREATE POLICY courses_participant_read ON courses
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM course_tees ct
      JOIN events e ON e.course_tee_id = ct.id
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE ct.course_id = courses.id
        AND lm.user_id = auth.uid()
    )
  );

-- course_tees / course_holes follow the same owner-write,
-- participant-read shape, joined up through courses.created_by and
-- through events respectively — same pattern, not repeated here.
```

### Public read access (standings/roster) — `SECURITY DEFINER` functions, not a relaxed policy

Standard RLS policies key on `auth.uid()`, which is `NULL` for an
unauthenticated visitor — so a "let anonymous users read this" policy
on the base tables isn't the right tool here; it would need a
`USING (true)` clause, which is exactly the blanket-access mistake to
avoid (it doesn't distinguish "safe column, safe to expose" from
"email/phone, never expose"). Instead, expose two narrow
`SECURITY DEFINER` functions that run with elevated privilege
internally but return only a hand-picked safe column set — contact
info is structurally impossible to leak through them because it's
never in the `RETURNS TABLE` shape, not because of a runtime check:

> **⚠ Placeholder, not a stub to ship as-is.** The query body below
> has the correct *shape* (return columns, security model, grant) but
> `0::NUMERIC, 0` for points/rank is a literal placeholder, not real
> logic. The real implementation must compute points using the
> engine in `architecture.md` §3.3 (same formula, same
> `points_scoring_basis`/`points_rule_version` the rest of the app
> uses — do not write a second, divergent points calculation here).
> This belongs in **build step 11** (roster/public views) — flagging
> it now so it isn't mistaken for "done" and silently shipped with
> fake data.

```sql
CREATE OR REPLACE FUNCTION public_league_standings(p_league_id UUID)
RETURNS TABLE (
  team_name TEXT,
  points NUMERIC,
  rank INTEGER
)
SECURITY DEFINER
SET search_path = public
LANGUAGE sql
STABLE
AS $$
  SELECT st.name, /* computed points */ 0::NUMERIC, 0
  FROM season_teams st
  JOIN seasons s ON s.id = st.season_id
  WHERE s.league_id = p_league_id;
  -- Real implementation joins through events/hole_scores to compute
  -- actual points per the engine in architecture.md §3.3 — this is
  -- the shape of the function, not the full query.
$$;

-- Takes an explicit season parameter rather than guessing "current
-- season" — a real bug in an earlier draft: without this, a player
-- who's been on a different season_team in each of 3 seasons got 3
-- duplicate rows back. The caller (frontend) already knows which
-- season's roster it's displaying, so this is the natural fix rather
-- than inventing an is_current flag on seasons.
--
-- NOTE on the fix itself: a naive `LEFT JOIN season_team_members ON
-- user_id = u.id` followed by a season-filtered join to season_teams
-- does NOT actually fix the duplicate-row problem — the first join
-- still fans out across every season the user has ever played before
-- the season filter ever applies. The correct fix pre-filters to the
-- target season inside a subquery BEFORE joining to users, so each
-- user contributes at most one row from that subquery.
CREATE OR REPLACE FUNCTION public_league_roster(p_league_id UUID, p_season_id UUID)
RETURNS TABLE (
  display_name TEXT,
  team_name TEXT,
  handicap_index NUMERIC
)
SECURITY DEFINER
SET search_path = public
LANGUAGE sql
STABLE
AS $$
  SELECT u.display_name, season_team.name, lm.league_handicap_index
  FROM league_memberships lm
  JOIN users u ON u.id = lm.user_id
  LEFT JOIN (
    SELECT stm.user_id, st.name
    FROM season_team_members stm
    JOIN season_teams st ON st.id = stm.season_team_id
    WHERE st.season_id = p_season_id
  ) season_team ON season_team.user_id = u.id
  WHERE lm.league_id = p_league_id;
  -- Deliberately does not select u.email or u.phone, regardless of
  -- roster_contact_visibility — that setting only governs visibility
  -- between league members, never public/anonymous access.
$$;

GRANT EXECUTE ON FUNCTION public_league_standings(UUID) TO anon;
GRANT EXECUTE ON FUNCTION public_league_roster(UUID, UUID) TO anon;
```

This is the actual mechanism referred to in `architecture.md` as "a
separate, narrower policy" — concretely, it's not a policy at all, but
a pair of privilege-escalating functions with a deliberately narrow
return shape, granted to the `anon` role specifically.

---

## 3. Consolidated literal config / magic-number table

Every number or fixed rule referenced anywhere in `architecture.md`,
in one place, so nothing is left to interpretation during the build:

| Value | Number | Source / notes |
|---|---|---|
| Course Handicap conversion | `ROUND(Handicap Index × Slope / 113)` | WHS standard. Required *before* ESC capping — not the same number as the player's raw Handicap Index. |
| ESC max score, course handicap ≤ 9 | Double bogey (par + 2) | WHS standard |
| ESC max score, course handicap 10–19 | 7 | WHS standard |
| ESC max score, course handicap 20–29 | 8 | WHS standard |
| ESC max score, course handicap 30–39 | 9 | WHS standard |
| ESC max score, course handicap ≥ 40 | 10 | WHS standard |
| Differential formula | `(AGS - CR) * 113 / Slope` | WHS standard, 113 is fixed (same constant as the Course Handicap formula above, different purpose — don't conflate the two) |
| Handicap index formula | best 8 of last 20 differentials, average, × 0.96 | WHS standard, fixed |
| Rounds needed for official (non-provisional) handicap | 3 | Confirmed default; admin can also directly assign via `manual_override_value` at any time |
| `skins_basis` valid values | `gross` / `net` / `both` / `team` | `'both'` runs gross and net independently; `'team'` is gross-only (scramble) |
| `points_scoring_basis` valid values | `gross` / `net` | Independent of `skins_basis` — defaults to `net` |
| Default points formula | 1 / 0.5 / 0 per hole (win/tie/loss) | Confirmed default, versioned as `per_hole_1_0.5_0` |
| Numpad max value in manual entry | 10 direct buttons, plus an "11+" button opening a bounded 11-20 stepper | Confirmed built in v1 — earlier "not built" framing was itself the gap, not a deliberate cut |
| Undo button visibility when empty | Hidden (not disabled) | Confirmed deliberate choice |
| Holes per event | 9 or 18 | Per-event setting, no other values |
| Stroke index allocation | Player gets a stroke on a hole if `stroke_index <= courseHandicap`; a 2nd stroke if `courseHandicap > 18` and `stroke_index <= courseHandicap - 18` | Standard WHS net-score allocation. Requires `course_holes.stroke_index`, 1–18, unique per tee. |
| 9-hole differential | Computed using 9-hole CR/Slope, then combined with the next/previous unmatched 9-hole differential into one combined 18-hole-equivalent entry for the handicap pool | Simplified from full WHS combining rules — see §4 pseudocode and the caveat there |
| `short_handed_points_rule` valid values | `score_stands_no_penalty` / `forfeit_missing_slot` | Confirmed configurable per league/event; only meaningful when `ghost_rule = 'short_handed'` |
| `score_entry_permission` valid values | `admins_only` / `group_members_and_admins` | Confirmed configurable per league |
| `sub_scoring_rule` mechanics | See §4 pseudocode `attributeSubRound` | Resolves which user's `handicap_history` gets the round; does not affect team points either way |
| Tee time generation | `tee_time = tee_time_start + (slot_index × tee_time_interval_minutes)` | Admin sets both per event; default interval 8 minutes (matches the real BNHL schedule screenshot) |
| `best_ball` team hole score | `min()` of individual scores (gross or net, per `points_scoring_basis`) among present team members for that hole | Each player's own score still counts toward their own handicap individually — unlike scramble, there's no shared/blended score |
| Course ownership/edit rights | Creator (`courses.created_by`) only | Confirmed "portfolio" model — see architecture.md §2 Courses |
| League invite delivery | Always a `token` (link/code); `invited_email` optional, admin's choice per invite | Confirmed: both methods can coexist per invite, not a global league setting |
| Invite expiry | 14 days | Confirmed default; `league_invites.expires_at` |
| Score conflict resolution | `score_conflicts.winning_hole_score_id` set; losing row gets `hole_scores.is_superseded = true` | Confirmed: never deleted, always excluded from scoring queries once superseded |
| `net_double_bogey` ghost formula | `(par + 2) - strokesReceivedOnHole(courseHandicap, strokeIndex)` | Confirmed literal formula, previously only described in prose |
| Round-robin rotation state | Derived by replaying `event_pairings` history each time, never stored separately | Confirmed deliberate; filtered to same format/team_size/roster as the event being scheduled |
| 9-hole "which nine" | `events.start_hole`: `1` (front) or `10` (back) | Confirmed; `hole_scores.hole_number` always stores real course hole numbers, never remapped |
| Front9/back9 ratings | Separate real values on `course_tees`, not half of the 18-hole rating | Confirmed; nullable, only required for 18-hole tees used in 9-hole events |
| Conditionally-required `events` fields | Enforced via `CHECK` constraints, not app-layer convention | `ghost_penalty_formula`, `ghost_penalty_custom_value`, `skins_basis`/`skins_tie_rule`/`skins_buyin_amount` |
| `league_handicap_index` sync | Postgres trigger (`on_handicap_history_change`) on `handicap_history`, skips update when `handicap_status = 'admin_assigned'` | Confirmed: trigger, not an app-layer update call |
| Scramble + `counts_toward_handicap` | `CHECK (format != 'scramble' OR counts_toward_handicap = false)` | Confirmed: prevented at the DB, not a silent engine no-op |
| Leaderboard finished signal | `round_submissions` row exists for that player/team in that event — nothing else | Confirmed; hole-count completeness is NOT used as a substitute signal |
| Autosave retry backoff | 2s, 4s, 8s, 16s, 32s (exponential, doubling), max 5 attempts | Confirmed; after 5 failures, cell flips to persistent `failed` state requiring manual retry |
| Leaderboard refresh interval | 30 seconds (periodic polling, not websockets) | Confirmed default; balances "feels live" against hosting cost on free-tier infra |
| `team_stroke_basis` valid values | `combined` (default) / `matched` | Confirmed configurable per event; the one genuinely missing algorithm Claude Code found — see architecture.md §3.3 |
| Skins carry-over payout | `skins_buyin_amount * (carry_over_count + 1)` | Confirmed; `carry_over_count` is a running total computed sequentially, not a backward walk |
| `void_hole` vs `carry_over` | Voiding does NOT roll the pot forward; only `carry_over` increments the running count | Confirmed: these are not the same thing |
| Season team uniqueness | `UNIQUE (season_id, user_id)` on `season_team_members`, via denormalized trigger-populated `season_id` | Confirmed: enforced at DB, not "probably fine at app layer" |
| `hole_scores` write pattern for team formats | `individual_stroke`: user_id only; `scramble`: event_team_id only; `best_ball`/`team_stroke`: BOTH user_id AND event_team_id | Confirmed; filtering on `event_team_id` in scoring engines works because both are set |
| Team skins payout | Split equally: one `ledger_entries` row per team member for `totalPayout / memberCount`, rounded down to nearest cent | Confirmed; `ledger_entries.user_id` stays NOT NULL since the split writes individual rows |
| `round_submissions` write pattern | `individual_stroke`/`best_ball`/`team_stroke`: `user_id` only; `scramble`: `event_team_id` only | Different from `hole_scores` (which sets both for best_ball/team_stroke); the exclusive pattern is what makes the partial unique indexes work |
| `scoreForBasis(row, basis)` | `'gross'` → `row.strokes`; `'net'` → `netScoreForHole(strokes, courseHandicap(index, slope), strokeIndex)` | Pre-fetch course_holes and league_memberships in bulk before the engine loop, not N+1 queries |
| `event_pairings.team_b_id = NULL` | Means a bye (odd team count) | Confirmed: applies to every format, not just team formats; no points awarded either way, bye slot rotates naturally via the circle method |

---

## 4. Invite email template (Resend)

Previously undescribed — trivial to decide, but needed immediately at
build step 3. No final app name exists yet (confirmed: decide later,
use a placeholder for now). **`YourLeagueApp` is the provisional name
to use in this template** — a real, grep-able string, not the literal
bracketed `[App Name]` text from an earlier draft, which risked
actually shipping in a real email if no one remembered to swap it.
Replace every occurrence of `YourLeagueApp` once a real name exists;
search for that exact string, not for brackets.

**Subject:** `{inviter_display_name} invited you to join {league_name} on YourLeagueApp`

**Body (plain text; HTML version should mirror this exactly, not add
unrelated marketing content):**

```
{inviter_display_name} has invited you to join "{league_name}" on YourLeagueApp.

Click here to join:
{invite_link}

This invite expires on {expires_at, formatted as a readable date}.

If you weren't expecting this invite, you can safely ignore this email.
```

`{invite_link}` is the app URL containing the invite's `token` (e.g.
`https://[app-domain]/invite/{token}`), not the raw token alone — the
recipient should be able to just click it.

---

## 5. Algorithm pseudocode

### Course Handicap conversion (run before ESC capping)
```
function courseHandicap(handicapIndex, slopeRating):
  return round(handicapIndex * slopeRating / 113)
```

### ESC capping
```
function escCap(courseHandicap, strokes, par):
  if courseHandicap <= 9:  maxScore = par + 2
  elif courseHandicap <= 19: maxScore = 7
  elif courseHandicap <= 29: maxScore = 8
  elif courseHandicap <= 39: maxScore = 9
  else: maxScore = 10
  return min(strokes, maxScore)
```

### Differential & index
```
function differential(adjustedGrossScore, courseRating, slopeRating):
  return (adjustedGrossScore - courseRating) * 113 / slopeRating

function handicapIndex(last20Differentials):
  best8 = lowest(last20Differentials, count=8)
  return average(best8) * 0.96
```

### Round-robin pairing (circle method, see architecture.md §3.1 for the full no-show/format-reset rules)
```
function generatePairings(currentEvent, lockedPairings):
  # Rotation state is DERIVED, not stored — query history fresh every time.
  compatibleHistory = SELECT event_pairings FROM past events
                         WHERE season_id = currentEvent.season_id
                           AND format = currentEvent.format
                           AND team_size = currentEvent.team_size
                           AND uses_same_season_team_roster(currentEvent)
                       # Events with a different format/team_size/roster
                       # (e.g. a scramble week) are simply absent from
                       # this query — not filtered out by a special
                       # case, just never matched in the first place.

  teams = activeSeasonTeams(currentEvent)
  unlocked = teams not already covered by lockedPairings
  if len(unlocked) is odd: add BYE placeholder
  rotate unlocked using circle method, informed by compatibleHistory,
    one position per call
  return lockedPairings + newPairingsFromRotation
```

### Points engine (default formula)
```
function pointsForHole(scoreA, scoreB):
  if scoreA < scoreB: return (1, 0)
  if scoreB < scoreA: return (0, 1)
  return (0.5, 0.5)
```

### `scoreForBasis` helper (referenced throughout — previously never defined, a real gap)
```
function scoreForBasis(row, basis):
  # row = one hole_scores record. basis = 'gross' or 'net'.
  if basis == 'gross':
    return row.strokes

  elif basis == 'net':
    # Requires two lookups:
    # 1. course_holes for this hole's stroke_index (difficulty rank 1-18)
    # 2. league_memberships for the player's league_handicap_index, to
    #    compute their Course Handicap for this tee.
    #
    # These lookups are done per-player per-hole — the results should be
    # pre-fetched in bulk at the start of the engine call (not N separate
    # queries per hole per player), but the logic here is per-row.
    tee = event.course_tee
    strokeIdx = course_holes[tee.id][row.hole_number].stroke_index
    handicapIndex = league_memberships[row.user_id].league_handicap_index
    courseHcp = courseHandicap(handicapIndex, tee.slope_rating)
    return netScoreForHole(row.strokes, courseHcp, strokeIdx)
    # netScoreForHole = row.strokes - strokesReceivedOnHole(courseHcp, strokeIdx)
    # strokesReceivedOnHole: +1 if strokeIdx <= courseHcp, +1 more if
    # courseHcp > 18 and strokeIdx <= courseHcp - 18 (see §5 pseudocode)
```

### Shared score-row filter (previously implied, not spelled out — every engine below depends on this)
```
function liveScoreRows(eventId, holeNumber):
  # The single filter every scoring engine (best_ball, team_stroke,
  # skins, points) must apply before doing anything else with
  # hole_scores rows. Spelling this out as one shared function rather
  # than re-stating "filter is_ghost and is_superseded" inline in
  # every engine — that repetition is exactly how one of them quietly
  # gets missed (which is what happened to best_ball and team_stroke
  # in an earlier draft: the filter was applied in the skins engine
  # but only implied, not actually written, elsewhere).
  return hole_scores
    WHERE event_id = eventId AND hole_number = holeNumber
      AND is_ghost = false
      AND is_superseded = false
```

### `team_stroke` team hole score (previously undefined — the one real content gap)
```
function teamStrokeHoleScore(event, team, hole):
  # Filtering on event_team_id works here because best_ball and
  # team_stroke hole_scores rows have BOTH user_id and event_team_id
  # set (per the resolved write-pattern table in architecture.md §2).
  # This filter would return empty for individual_stroke rows (which
  # have event_team_id = NULL) — correct behavior, since individual_stroke
  # doesn't use this function at all.
  presentScores = [scoreForBasis(row, event.points_scoring_basis)
                   for row in liveScoreRows(event.id, hole)
                   if row.event_team_id == team.id]
  if event.team_stroke_basis == 'combined':
    return sum(presentScores)
  # 'matched' doesn't produce a single team score per hole at all —
  # it produces one result PER MATCHUP, summed at the team-total level
  # instead. See computeTeamStrokePairing below.

function computeTeamStrokePairing(event, teamA, teamB):
  if event.team_stroke_basis == 'combined':
    pointsA = 0; pointsB = 0
    for hole in event.holes:
      scoreA = teamStrokeHoleScore(event, teamA, hole)
      scoreB = teamStrokeHoleScore(event, teamB, hole)
      (pA, pB) = pointsForHole(scoreA, scoreB)
      pointsA += pA; pointsB += pB
    return (pointsA, pointsB)

  elif event.team_stroke_basis == 'matched':
    # Pairing order = each team's event_team_members rows in creation
    # order — position 1 vs position 1, position 2 vs position 2.
    # A deliberate simplification, not an oversight: no separate
    # "who plays whom" config screen exists for this.
    #
    # UNEQUAL TEAM SIZES (previously a real gap — naive zip() silently
    # truncates and the extra player's holes vanish from scoring
    # entirely, invisible rather than handled). This happens when one
    # team is short-handed (ghost_rule = 'short_handed', no sub
    # available) — not from team_size being configured differently,
    # since both teams in a pairing share the same event.team_size.
    # Resolved by reusing the EXISTING short_handed_points_rule
    # setting rather than inventing a new one: an unmatched player is
    # exactly the same situation as a missing matchup slot, just
    # discovered from the matched-mode pairing logic instead of a
    # missing-player check elsewhere.
    pairs = zip(teamA.membersInCreationOrder, teamB.membersInCreationOrder)
    unmatchedA = teamA.membersInCreationOrder[len(teamB.membersInCreationOrder):]
    unmatchedB = teamB.membersInCreationOrder[len(teamA.membersInCreationOrder):]

    pointsA = 0; pointsB = 0
    for (playerA, playerB) in pairs:
      for hole in event.holes:
        scoreA = scoreForHole(playerA, hole, event.points_scoring_basis)
        scoreB = scoreForHole(playerB, hole, event.points_scoring_basis)
        (pA, pB) = pointsForHole(scoreA, scoreB)
        pointsA += pA; pointsB += pB

    # Apply short_handed_points_rule to whichever side has unmatched
    # players (only one side ever will, by definition of "the other
    # team is short-handed").
    for unmatchedPlayer in unmatchedA:
      if event.short_handed_points_rule == 'forfeit_missing_slot':
        pointsA += fullPointsForAllHoles(event)  # this player's matchup is a forfeit win for team A
      # 'score_stands_no_penalty' -> contributes nothing either way, no points added for this slot
    for unmatchedPlayer in unmatchedB:
      if event.short_handed_points_rule == 'forfeit_missing_slot':
        pointsB += fullPointsForAllHoles(event)

    return (pointsA, pointsB)

function scoreForHole(player, hole, basis):
  rows = [row for row in liveScoreRows(eventIdFor(hole), hole) if row.user_id == player.id]
  return scoreForBasis(rows[0], basis) if rows else null
```

### Skins engine
```
function computeSkins(event, basis):
  # Holes are processed IN ORDER, maintaining a running carry count —
  # this is the resolution to the carry-over payout gap: rather than a
  # fragile backward walk counting consecutive prior carried_over=true
  # rows at payout time, the running total is built up naturally as a
  # side effect of the loop already iterating holes sequentially.
  runningCarryCount = 0
  for hole in event.holes:
    scores = allScoresForHole(event, hole, basis)   # per-user or per-team; ghost/superseded filtering happens inside
    minScore = min(scores.values())
    winners = [k for k, v in scores if v == minScore]
    if len(winners) == 1:
      recordSkinWin(winners[0], hole, basis, runningCarryCount)
      runningCarryCount = 0   # pot is claimed, reset for the next hole
    else:
      runningCarryCount = applyTieRule(event.skins_tie_rule, hole, basis, runningCarryCount)

function recordSkinWin(winner, hole, basis, carryCountAtWin):
  # UPSERT on (event_id, hole_number, basis) — recalculating skins
  # after a late score correction must overwrite the prior result for
  # that hole+basis, not double-insert a second row alongside it.
  #
  # carryCountAtWin = however many consecutive holes rolled in before
  # this win (0 if the immediately prior hole wasn't carried). Payout
  # = skins_buyin_amount * (carryCountAtWin + 1) — written to
  # ledger_entries separately, using THIS row's carry_over_count as
  # the literal source of truth for the multiplier, not a recount.
  INSERT INTO skins_results (event_id, hole_number, basis, winning_user_id, winning_team_id, carried_over, carry_over_count)
    VALUES (event.id, hole, basis, winnerUserId(winner), winnerTeamId(winner), false, carryCountAtWin)
    ON CONFLICT (event_id, hole_number, basis)
    DO UPDATE SET winning_user_id = EXCLUDED.winning_user_id,
                  winning_team_id = EXCLUDED.winning_team_id,
                  carried_over = false,
                  carry_over_count = EXCLUDED.carry_over_count

  totalPayout = event.skins_buyin_amount * (carryCountAtWin + 1)
  note = carryCountAtWin > 0 ? ('Includes ' || carryCountAtWin || ' carried hole(s)') : NULL

  if basis == 'team':
    # Team win (scramble week) — ledger_entries.user_id is NOT NULL, so
    # we can't write a single team-level row. Confirmed resolution: split
    # equally across all team members. One ledger row per member for
    # (totalPayout / memberCount). Integer division intentional — if the
    # split isn't exact (e.g. $5 split 3 ways) the fractional cent is
    # simply not recorded; close enough for informal treasury tracking.
    members = SELECT user_id FROM event_team_members WHERE event_team_id = winnerTeamId(winner)
    splitAmount = FLOOR(totalPayout / COUNT(members) * 100) / 100   # rounds down to nearest cent per member
    for member in members:
      INSERT INTO ledger_entries (league_id, user_id, event_id, type, amount, note)
        VALUES (leagueIdFor(event), member.user_id, event.id, 'skins_payout', splitAmount, note)
  else:
    # Individual win — one ledger row for the full amount
    INSERT INTO ledger_entries (league_id, user_id, event_id, type, amount, note)
      VALUES (leagueIdFor(event), winnerUserId(winner), event.id, 'skins_payout', totalPayout, note)

function applyTieRule(tieRule, hole, basis, runningCarryCount):
  # Same upsert pattern — a voided/carried-over hole still gets exactly
  # one row for (event_id, hole_number, basis), just with no winner.
  if tieRule == 'void_hole':
    newCarryCount = 0   # voiding does NOT roll the pot — it's simply
                         # lost for that hole, distinct from carry_over
    carriedFlag = false
  else:  # 'carry_over'
    newCarryCount = runningCarryCount + 1
    carriedFlag = true

  INSERT INTO skins_results (event_id, hole_number, basis, winning_user_id, winning_team_id, carried_over, carry_over_count)
    VALUES (event.id, hole, basis, NULL, NULL, carriedFlag, newCarryCount)
    ON CONFLICT (event_id, hole_number, basis)
    DO UPDATE SET winning_user_id = NULL,
                  winning_team_id = NULL,
                  carried_over = EXCLUDED.carried_over,
                  carry_over_count = EXCLUDED.carry_over_count

  return newCarryCount

function allScoresForHole(event, hole, basis):
  # Built on liveScoreRows (above) — no separate excludeGhosts flag
  # needed anymore, since the shared helper always filters both
  # is_ghost and is_superseded. An earlier version of this function
  # had its own inline filtering, duplicated from (and slightly
  # inconsistent with) what the other engines needed.
  rows = liveScoreRows(event.id, hole)
  return { row.user_id_or_team_id: scoreForBasis(row, basis) for row in rows }
```

### Net score allocation per hole (needed by net skins and net points — both were missing this)
```
function strokesReceivedOnHole(courseHandicap, strokeIndex):
  strokes = 0
  if strokeIndex <= courseHandicap: strokes += 1
  if courseHandicap > 18 and strokeIndex <= (courseHandicap - 18): strokes += 1
  return strokes

function netScoreForHole(grossStrokes, courseHandicap, strokeIndex):
  return grossStrokes - strokesReceivedOnHole(courseHandicap, strokeIndex)
```

### Ghost penalty — `net_double_bogey` formula (confirmed, not a guess)
```
function netDoubleBogeyGhostScore(par, courseHandicap, strokeIndex):
  return (par + 2) - strokesReceivedOnHole(courseHandicap, strokeIndex)
```

### Handicap recompute on conflict resolution (previously left as "accept staleness" — resolved instead)
```
function resolveScoreConflict(conflictId, winningHoleScoreId, resolvingAdminId):
  conflict = SELECT * FROM score_conflicts WHERE id = conflictId

  UPDATE score_conflicts
    SET winning_hole_score_id = winningHoleScoreId,
        status = 'resolved',
        resolved_by = resolvingAdminId,
        resolved_at = now()
    WHERE id = conflictId

  losingId = (winningHoleScoreId == conflict.source_a_hole_score_id)
               ? conflict.source_b_hole_score_id
               : conflict.source_a_hole_score_id
  UPDATE hole_scores SET is_superseded = true WHERE id = losingId
  UPDATE hole_scores SET is_superseded = false WHERE id = winningHoleScoreId

  event = SELECT * FROM events WHERE id = conflict.event_id
  affectedUserId = conflict.user_id  # null for team-shared scores (scramble) — no individual handicap to recompute in that case

  IF event.counts_toward_handicap AND affectedUserId IS NOT NULL:
    existingRow = SELECT * FROM handicap_history
                    WHERE league_id = leagueIdFor(event) AND user_id = affectedUserId
                      AND event_id = event.id
    IF existingRow exists:
      # Re-run the same ESC/differential/index computation as a normal
      # round (architecture.md §3.2), then UPSERT — this is a plain
      # ON CONFLICT, not a special case, because handicap_history
      # already has UNIQUE (league_id, user_id, event_id).
      recomputed = runHandicapEngineForRound(affectedUserId, event.id)
      INSERT INTO handicap_history (league_id, user_id, event_id, gross_score,
        adjusted_gross_score, course_rating, slope_rating, differential,
        counted_toward_handicap, resulting_handicap_index)
        VALUES (recomputed...)
        ON CONFLICT (league_id, user_id, event_id) DO UPDATE
        SET gross_score = EXCLUDED.gross_score,
            adjusted_gross_score = EXCLUDED.adjusted_gross_score,
            differential = EXCLUDED.differential,
            resulting_handicap_index = EXCLUDED.resulting_handicap_index
      # on_handicap_history_change fires on this UPDATE automatically —
      # league_memberships.league_handicap_index resyncs as a
      # consequence, not as a second step this function has to remember.
```

### Which-nine resolution and rating selection (previously missing — a real gap)
```
function holesInPlay(event):
  # Returns the actual course_holes.hole_number values in scope,
  # INCLUSIVE of both endpoints (an earlier version of this pseudocode
  # had an off-by-one — Python-style range(1,18) or range(N,N+8) would
  # both silently drop the last hole. Written here as an explicit
  # inclusive range to remove any ambiguity about endpoint inclusion.
  # hole_scores.hole_number ALWAYS stores real course hole numbers
  # (1-18) — never a relative 1-9 index — so this is purely about
  # which range is valid/expected for this event, not a remapping.
  if event.holes_played == 18:
    return inclusiveRange(1, 18)             # holes 1 through 18, both included
  else:
    return inclusiveRange(event.start_hole, event.start_hole + 8)
    # start_hole = 1  -> holes 1 through 9, both included  (front, or the whole tee if it's a dedicated 9-hole course)
    # start_hole = 10 -> holes 10 through 18, both included (back)

function ratingForEvent(event, courseTee):
  holeCount = COUNT(course_holes WHERE course_tee_id = courseTee.id)
  if event.holes_played == 18:
    return (courseTee.course_rating, courseTee.slope_rating)
  elif holeCount == 9:
    # Dedicated 9-hole course — the only rating that exists IS the
    # relevant one, there's no "other nine" to separately rate.
    return (courseTee.course_rating, courseTee.slope_rating)
  elif event.start_hole == 1:
    return (courseTee.front9_course_rating, courseTee.front9_slope_rating)
  else:
    return (courseTee.back9_course_rating, courseTee.back9_slope_rating)
```

### 9-hole differential combining (simplified — see caveat below)
```
function process9HoleRound(leagueId, userId, eventId, newDifferential9):
  pending = SELECT * FROM pending_nine_hole_differentials
              WHERE league_id = leagueId AND user_id = userId

  if pending exists:
    combined = pending.differential + newDifferential9
    insertIntoHandicapPool(leagueId, userId, eventId, combined)
    DELETE FROM pending_nine_hole_differentials WHERE id = pending.id

  else:
    INSERT INTO pending_nine_hole_differentials
      (league_id, user_id, event_id, differential)
      VALUES (leagueId, userId, eventId, newDifferential9)
    # Not yet inserted into the 20-round pool — waits for a match.
    # CAVEAT: full WHS rules allow combining with an "expected"
    # differential if no second 9-hole round arrives within a
    # reasonable window. Not implemented in v1 — an unmatched 9 stays
    # pending indefinitely (state lives in
    # pending_nine_hole_differentials, UNIQUE per league+user so there
    # is never more than one row pending at a time). Revisit only if
    # leagues that play 9 holes irregularly report this as a real
    # problem in practice.
```

### Best ball team hole score
```
function bestBallTeamScoreForHole(event, team, hole):
  # Built on liveScoreRows (same shared helper skins and team_stroke
  # use) — an earlier draft only asserted "absent players aren't in
  # the list" without showing where that list actually comes from,
  # which is exactly the kind of implicit assumption that quietly
  # breaks if someone reimplements this without realizing a ghost row
  # (is_ghost = true) still physically exists in hole_scores and needs
  # active filtering, not just absence-by-construction.
  presentPlayerScores = [scoreForBasis(row, event.points_scoring_basis)
                         for row in liveScoreRows(event.id, hole)
                         if row.event_team_id == team.id]
  return min(presentPlayerScores)
  # Each player's own gross score is still written to their personal
  # handicap_history independently — best_ball does not blend scores
  # the way scramble does, so counts_toward_handicap can default true.
```

### Sub round attribution (resolves the previously-ambiguous sub_scoring_rule)
```
function attributeSubRound(subUserId, absentUserId, subScoringRule, roundData):
  # The score is ALWAYS recorded under subUserId in hole_scores —
  # the sub is who physically played, so that's whose strokes are real.
  writeHoleScores(userId=subUserId, roundData)

  # sub_scoring_rule only decides whose handicap_history this round
  # feeds — it has no effect on team points, which are based on
  # whatever score was actually posted, regardless of this setting.
  if subScoringRule == 'counts_for_sub':
    writeHandicapHistoryRow(userId=subUserId, roundData)
    # absentUserId gets no handicap_history row this event — same as a bye
  elif subScoringRule == 'counts_for_absent':
    writeHandicapHistoryRow(userId=absentUserId, roundData)
    # subUserId gets no handicap_history row from this round either —
    # they were filling in, not building their own index from it
```

### Short-handed points (the other previously-undefined ghost_rule branch)
```
function applyShortHanded(missingPlayerSlot, rule):
  if rule == 'score_stands_no_penalty':
    # Team/player matchup proceeds using only the scores actually
    # posted by present players. No phantom score, no points penalty
    # purely for being short-handed.
    return
  elif rule == 'forfeit_missing_slot':
    # Only the specific matchup slot(s) tied to the missing player
    # forfeit (treated as a loss for points purposes) — this does NOT
    # cascade into a whole-team forfeit. That's team_no_show_rule's
    # job, for when the entire team is absent, not one player.
    recordForfeitForSlot(missingPlayerSlot)
```

### Tee time generation
```
function generateTeeTimes(event, slotCount):
  for slotIndex in range(slotCount):
    teeTime = event.tee_time_start + (slotIndex * event.tee_time_interval_minutes)
    assignToSlot(slotIndex, teeTime)
  # Admin sets tee_time_start and tee_time_interval_minutes per event
  # when creating it (default interval 8 minutes). The round-robin
  # scheduler (above) only decides WHICH teams occupy WHICH slot
  # index — it never invents the time values themselves.
```
