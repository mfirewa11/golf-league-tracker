-- Golf League App — complete schema
-- Paste this entire file into the Supabase SQL editor and run it.
-- Order matters: tables are created in foreign-key dependency order.

-- ============================================================
-- CORE IDENTITY & LEAGUE STRUCTURE
-- ============================================================

CREATE TABLE users (
  id           UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email        TEXT UNIQUE NOT NULL,
  phone        TEXT,
  display_name TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Auto-create a public.users row whenever Supabase Auth creates auth.users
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
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name                      TEXT NOT NULL,
  created_by                UUID NOT NULL REFERENCES users(id),
  settings                  JSONB NOT NULL DEFAULT '{}',
  roster_contact_visibility TEXT NOT NULL DEFAULT 'admins_only'
                              CHECK (roster_contact_visibility IN ('all_members','admins_only')),
  score_entry_permission    TEXT NOT NULL DEFAULT 'group_members_and_admins'
                              CHECK (score_entry_permission IN ('admins_only','group_members_and_admins')),
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE league_memberships (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id             UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id               UUID NOT NULL REFERENCES users(id),
  role                  TEXT NOT NULL CHECK (role IN ('admin','player','sub_only')),
  league_handicap_index NUMERIC(4,1),
  handicap_status       TEXT NOT NULL DEFAULT 'provisional'
                          CHECK (handicap_status IN ('provisional','official','admin_assigned')),
  manual_override_value NUMERIC(4,1),
  manual_override_by    UUID REFERENCES users(id),
  manual_override_at    TIMESTAMPTZ,
  joined_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (league_id, user_id)
);

CREATE TABLE league_invites (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id     UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  invited_by    UUID NOT NULL REFERENCES users(id),
  invited_email TEXT,
  role          TEXT NOT NULL DEFAULT 'player'
                  CHECK (role IN ('admin','player','sub_only')),
  token         TEXT NOT NULL UNIQUE,
  status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','accepted','revoked','expired')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at    TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '14 days'),
  accepted_at   TIMESTAMPTZ,
  accepted_by   UUID REFERENCES users(id)
);

CREATE TABLE seasons (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id  UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  start_date DATE NOT NULL,
  end_date   DATE
);

CREATE TABLE season_teams (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id   UUID NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  team_number INTEGER NOT NULL,
  name        TEXT,
  UNIQUE (season_id, team_number)
);

-- season_id is denormalized and trigger-populated — never set by app code
CREATE TABLE season_team_members (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_team_id UUID NOT NULL REFERENCES season_teams(id) ON DELETE CASCADE,
  user_id        UUID NOT NULL REFERENCES users(id),
  season_id      UUID NOT NULL REFERENCES seasons(id),
  UNIQUE (season_team_id, user_id),
  UNIQUE (season_id, user_id)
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

CREATE TABLE courses (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id)
);

-- front9/back9 ratings are separate real golf numbers, not half of 18-hole rating.
-- Nullable: only required for 18-hole tees used in 9-hole events.
CREATE TABLE course_tees (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id            UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name                 TEXT NOT NULL,
  course_rating        NUMERIC(4,1) NOT NULL,
  slope_rating         INTEGER NOT NULL,
  front9_course_rating NUMERIC(4,1),
  front9_slope_rating  INTEGER,
  back9_course_rating  NUMERIC(4,1),
  back9_slope_rating   INTEGER
);

CREATE TABLE course_holes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  course_tee_id UUID NOT NULL REFERENCES course_tees(id) ON DELETE CASCADE,
  hole_number   INTEGER NOT NULL CHECK (hole_number BETWEEN 1 AND 18),
  par           INTEGER NOT NULL CHECK (par BETWEEN 3 AND 6),
  stroke_index  INTEGER NOT NULL CHECK (stroke_index BETWEEN 1 AND 18),
  UNIQUE (course_tee_id, hole_number),
  UNIQUE (course_tee_id, stroke_index)
);

-- ============================================================
-- EVENTS
-- ============================================================

CREATE TABLE events (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  season_id                 UUID NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  event_number              INTEGER NOT NULL,
  date                      DATE NOT NULL,
  course_tee_id             UUID NOT NULL REFERENCES course_tees(id),
  holes_played              INTEGER NOT NULL CHECK (holes_played IN (9, 18)),
  start_hole                INTEGER NOT NULL DEFAULT 1 CHECK (start_hole IN (1, 10)),
  format                    TEXT NOT NULL
                              CHECK (format IN ('individual_stroke','team_stroke','scramble','best_ball')),
  team_size                 INTEGER NOT NULL DEFAULT 1 CHECK (team_size >= 1),
  team_stroke_basis         TEXT NOT NULL DEFAULT 'combined'
                              CHECK (team_stroke_basis IN ('combined','matched')),
  counts_toward_handicap    BOOLEAN NOT NULL DEFAULT true,
  sub_scoring_rule          TEXT NOT NULL DEFAULT 'counts_for_sub'
                              CHECK (sub_scoring_rule IN ('counts_for_sub','counts_for_absent')),
  ghost_rule                TEXT NOT NULL DEFAULT 'fixed_penalty'
                              CHECK (ghost_rule IN ('fixed_penalty','short_handed')),
  ghost_penalty_formula     TEXT
                              CHECK (ghost_penalty_formula IN ('double_par','net_double_bogey','custom_value')),
  ghost_penalty_custom_value INTEGER,
  short_handed_points_rule  TEXT NOT NULL DEFAULT 'score_stands_no_penalty'
                              CHECK (short_handed_points_rule IN ('score_stands_no_penalty','forfeit_missing_slot')),
  team_no_show_rule         TEXT NOT NULL DEFAULT 'forfeit_full_points'
                              CHECK (team_no_show_rule IN ('forfeit_full_points','voided')),
  skins_enabled             BOOLEAN NOT NULL DEFAULT false,
  skins_buyin_amount        NUMERIC(8,2),
  skins_basis               TEXT CHECK (skins_basis IN ('gross','net','both','team')),
  skins_tie_rule            TEXT CHECK (skins_tie_rule IN ('void_hole','carry_over')),
  points_scoring_basis      TEXT NOT NULL DEFAULT 'net'
                              CHECK (points_scoring_basis IN ('gross','net')),
  points_rule_version       TEXT NOT NULL DEFAULT 'per_hole_1_0.5_0',
  tee_time_start            TIME NOT NULL,
  tee_time_interval_minutes INTEGER NOT NULL DEFAULT 8,
  UNIQUE (season_id, event_number),
  CHECK (ghost_rule != 'fixed_penalty' OR ghost_penalty_formula IS NOT NULL),
  CHECK (ghost_penalty_formula != 'custom_value' OR ghost_penalty_custom_value IS NOT NULL),
  CHECK (NOT skins_enabled OR skins_basis IS NOT NULL),
  CHECK (NOT skins_enabled OR skins_tie_rule IS NOT NULL),
  CHECK (NOT skins_enabled OR skins_buyin_amount IS NOT NULL),
  CHECK (holes_played = 9 OR start_hole = 1),
  CHECK (format != 'scramble' OR counts_toward_handicap = false)
);

CREATE TABLE event_teams (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id       UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  season_team_id UUID REFERENCES season_teams(id),
  no_show        BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE event_team_members (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_team_id   UUID NOT NULL REFERENCES event_teams(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL REFERENCES users(id),
  is_sub          BOOLEAN NOT NULL DEFAULT false,
  sub_for_user_id UUID REFERENCES users(id)
);

CREATE TABLE event_pairings (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id            UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  team_a_id           UUID NOT NULL REFERENCES event_teams(id),
  team_b_id           UUID REFERENCES event_teams(id),
  tee_time            TIME NOT NULL,
  tee_time_slot_index INTEGER NOT NULL,
  locked              BOOLEAN NOT NULL DEFAULT false
);

-- ============================================================
-- SCORES
-- ============================================================

-- Deferred (OCR not in v1) — included so adding OCR later is additive
CREATE TABLE scorecard_scans (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  image_url   TEXT NOT NULL,
  uploaded_by UUID NOT NULL REFERENCES users(id),
  ocr_status  TEXT NOT NULL DEFAULT 'pending'
                CHECK (ocr_status IN ('pending','reviewed','failed')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Write pattern: individual_stroke → user_id only; scramble → event_team_id only;
-- best_ball/team_stroke → BOTH user_id AND event_team_id
-- No UNIQUE on (event_id, hole_number, user_id) — intentional, allows two candidate
-- rows to coexist while a score_conflicts entry is open.
CREATE TABLE hole_scores (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id          UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  scorecard_scan_id UUID REFERENCES scorecard_scans(id),
  user_id           UUID REFERENCES users(id),
  event_team_id     UUID REFERENCES event_teams(id),
  hole_number       INTEGER NOT NULL CHECK (hole_number BETWEEN 1 AND 18),
  strokes           INTEGER NOT NULL CHECK (strokes BETWEEN 1 AND 20),
  is_ghost          BOOLEAN NOT NULL DEFAULT false,
  is_superseded     BOOLEAN NOT NULL DEFAULT false,
  ocr_confidence    NUMERIC(3,2),
  was_corrected     BOOLEAN NOT NULL DEFAULT false,
  edited_by         UUID REFERENCES users(id),
  edited_at         TIMESTAMPTZ,
  CHECK (user_id IS NOT NULL OR event_team_id IS NOT NULL)
);

-- Write pattern: individual_stroke/best_ball/team_stroke → user_id only (one per player);
-- scramble → event_team_id only (one per team). Unlike hole_scores, never both at once.
CREATE TABLE round_submissions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id      UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id       UUID REFERENCES users(id),
  event_team_id UUID REFERENCES event_teams(id),
  submitted_by  UUID NOT NULL REFERENCES users(id),
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (user_id IS NOT NULL OR event_team_id IS NOT NULL)
);

CREATE UNIQUE INDEX round_submissions_user_unique
  ON round_submissions (event_id, user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX round_submissions_team_unique
  ON round_submissions (event_id, event_team_id) WHERE event_team_id IS NOT NULL;

CREATE TABLE score_conflicts (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id               UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  hole_number            INTEGER NOT NULL,
  user_id                UUID REFERENCES users(id),
  event_team_id          UUID REFERENCES event_teams(id),
  source_a_hole_score_id UUID NOT NULL REFERENCES hole_scores(id),
  source_b_hole_score_id UUID NOT NULL REFERENCES hole_scores(id),
  winning_hole_score_id  UUID REFERENCES hole_scores(id),
  status                 TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
  resolved_by            UUID REFERENCES users(id),
  resolved_at            TIMESTAMPTZ,
  CHECK (
    status = 'open'
    OR winning_hole_score_id IN (source_a_hole_score_id, source_b_hole_score_id)
  ),
  CHECK (user_id IS NOT NULL OR event_team_id IS NOT NULL)
);

-- ============================================================
-- HANDICAP
-- ============================================================

CREATE TABLE handicap_history (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id                UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id                  UUID NOT NULL REFERENCES users(id),
  event_id                 UUID NOT NULL REFERENCES events(id),
  gross_score              INTEGER NOT NULL,
  adjusted_gross_score     INTEGER NOT NULL,
  course_rating            NUMERIC(4,1) NOT NULL,
  slope_rating             INTEGER NOT NULL,
  differential             NUMERIC(5,2) NOT NULL,
  counted_toward_handicap  BOOLEAN NOT NULL,
  resulting_handicap_index NUMERIC(4,1) NOT NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (league_id, user_id, event_id)
);

-- Keeps league_memberships.league_handicap_index in sync after every round.
-- Skips update when handicap_status = 'admin_assigned' to preserve overrides.
CREATE OR REPLACE FUNCTION recompute_league_handicap(p_league_id UUID, p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  v_status           TEXT;
  v_qualifying_count INTEGER;
  v_computed_index   NUMERIC(4,1);
BEGIN
  SELECT handicap_status INTO v_status
    FROM league_memberships
    WHERE league_id = p_league_id AND user_id = p_user_id;

  IF v_status = 'admin_assigned' THEN
    RETURN;
  END IF;

  SELECT COUNT(*) INTO v_qualifying_count
    FROM handicap_history
    WHERE league_id = p_league_id AND user_id = p_user_id
      AND counted_toward_handicap = true;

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

-- At most one unmatched 9-hole differential per player per league at a time
CREATE TABLE pending_nine_hole_differentials (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id    UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id),
  event_id     UUID NOT NULL REFERENCES events(id),
  differential NUMERIC(5,2) NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (league_id, user_id)
);

-- ============================================================
-- SKINS & TREASURY
-- ============================================================

CREATE TABLE skins_results (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id         UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  hole_number      INTEGER NOT NULL,
  basis            TEXT NOT NULL CHECK (basis IN ('gross','net','team')),
  winning_user_id  UUID REFERENCES users(id),
  winning_team_id  UUID REFERENCES event_teams(id),
  carried_over     BOOLEAN NOT NULL DEFAULT false,
  carry_over_count INTEGER NOT NULL DEFAULT 0 CHECK (carry_over_count >= 0),
  UNIQUE (event_id, hole_number, basis)
);

CREATE TABLE ledger_entries (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  league_id  UUID NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id),
  event_id   UUID REFERENCES events(id),
  type       TEXT NOT NULL CHECK (type IN ('dues_in','skins_payout','adjustment')),
  amount     NUMERIC(8,2) NOT NULL,
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- INDEXES
-- ============================================================

CREATE INDEX idx_hole_scores_event       ON hole_scores(event_id);
CREATE INDEX idx_hole_scores_user        ON hole_scores(user_id);
CREATE INDEX idx_hole_scores_team        ON hole_scores(event_team_id);
CREATE INDEX idx_league_memberships_league ON league_memberships(league_id);
CREATE INDEX idx_league_memberships_user   ON league_memberships(user_id);
CREATE INDEX idx_events_season           ON events(season_id);
CREATE INDEX idx_handicap_history_user_league ON handicap_history(user_id, league_id);
CREATE INDEX idx_event_pairings_event    ON event_pairings(event_id);
CREATE INDEX idx_league_invites_league   ON league_invites(league_id);
CREATE INDEX idx_league_invites_token    ON league_invites(token);
CREATE INDEX idx_courses_created_by      ON courses(created_by);
CREATE INDEX idx_score_conflicts_event   ON score_conflicts(event_id);

-- ============================================================
-- ROW-LEVEL SECURITY
-- ============================================================
-- Strategy: RLS enforces multi-tenant isolation (no cross-league reads).
-- All mutations go through service-role Route Handlers which enforce
-- role-based authorization (admin vs. player) in application code.
-- Exception: hole_scores and round_submissions allow member INSERT/UPDATE
-- via user JWT (Route Handlers still call assertCanEnterScores first).

ALTER TABLE users                         ENABLE ROW LEVEL SECURITY;
ALTER TABLE leagues                       ENABLE ROW LEVEL SECURITY;
ALTER TABLE league_memberships            ENABLE ROW LEVEL SECURITY;
ALTER TABLE league_invites                ENABLE ROW LEVEL SECURITY;
ALTER TABLE seasons                       ENABLE ROW LEVEL SECURITY;
ALTER TABLE season_teams                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE season_team_members           ENABLE ROW LEVEL SECURITY;
ALTER TABLE courses                       ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_tees                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE course_holes                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE events                        ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_teams                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_team_members            ENABLE ROW LEVEL SECURITY;
ALTER TABLE event_pairings                ENABLE ROW LEVEL SECURITY;
ALTER TABLE scorecard_scans               ENABLE ROW LEVEL SECURITY;
ALTER TABLE hole_scores                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE round_submissions             ENABLE ROW LEVEL SECURITY;
ALTER TABLE score_conflicts               ENABLE ROW LEVEL SECURITY;
ALTER TABLE handicap_history              ENABLE ROW LEVEL SECURITY;
ALTER TABLE pending_nine_hole_differentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE skins_results                 ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries                ENABLE ROW LEVEL SECURITY;

-- users: own row OR any user sharing a league.
-- Uses user_league_ids() SECURITY DEFINER helper (defined below) to avoid
-- the infinite-recursion cycle of the old self-referential subquery.
CREATE POLICY users_select ON users
  FOR SELECT USING (
    id = auth.uid()
    OR id IN (
      SELECT user_id FROM league_memberships
      WHERE league_id IN (SELECT user_league_ids(auth.uid()))
    )
  );

CREATE POLICY users_update_own ON users
  FOR UPDATE USING (id = auth.uid()) WITH CHECK (id = auth.uid());

-- leagues: any member of the league
CREATE POLICY leagues_select ON leagues
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM league_memberships
      WHERE league_id = leagues.id AND user_id = auth.uid()
    )
  );

-- Helper: returns league IDs for a given user without triggering lm_select RLS.
-- SECURITY DEFINER + parameterized uid (not auth.uid() inside function) breaks
-- the infinite-recursion cycle that a self-referential policy would create.
CREATE OR REPLACE FUNCTION user_league_ids(uid UUID)
RETURNS SETOF UUID
SECURITY DEFINER
SET search_path = public
LANGUAGE sql
STABLE
AS $$
  SELECT league_id FROM league_memberships WHERE user_id = uid;
$$;

-- league_memberships: members of the same league
-- auth.uid() is evaluated in the policy (caller context), not inside the function.
CREATE POLICY lm_select ON league_memberships
  FOR SELECT USING (
    league_id IN (SELECT user_league_ids(auth.uid()))
  );

-- league_invites: members of the league
CREATE POLICY invites_select ON league_invites
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM league_memberships
      WHERE league_id = league_invites.league_id AND user_id = auth.uid()
    )
  );

-- seasons: members of the league
CREATE POLICY seasons_select ON seasons
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM league_memberships
      WHERE league_id = seasons.league_id AND user_id = auth.uid()
    )
  );

-- season_teams: members via season → league
CREATE POLICY season_teams_select ON season_teams
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM seasons s
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE s.id = season_teams.season_id AND lm.user_id = auth.uid()
    )
  );

-- season_team_members: members via season_team → season → league
CREATE POLICY stm_select ON season_team_members
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM season_teams st
      JOIN seasons s ON s.id = st.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE st.id = season_team_members.season_team_id AND lm.user_id = auth.uid()
    )
  );

-- courses: creator has full access; league participants get read-only
CREATE POLICY courses_owner ON courses
  USING (created_by = auth.uid())
  WITH CHECK (created_by = auth.uid());

CREATE POLICY courses_participant_read ON courses
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM course_tees ct
      JOIN events e ON e.course_tee_id = ct.id
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE ct.course_id = courses.id AND lm.user_id = auth.uid()
    )
  );

CREATE POLICY course_tees_owner ON course_tees
  USING (
    EXISTS (SELECT 1 FROM courses WHERE id = course_tees.course_id AND created_by = auth.uid())
  )
  WITH CHECK (
    EXISTS (SELECT 1 FROM courses WHERE id = course_tees.course_id AND created_by = auth.uid())
  );

CREATE POLICY course_tees_participant_read ON course_tees
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.course_tee_id = course_tees.id AND lm.user_id = auth.uid()
    )
  );

CREATE POLICY course_holes_owner ON course_holes
  USING (
    EXISTS (
      SELECT 1 FROM course_tees ct
      JOIN courses c ON c.id = ct.course_id
      WHERE ct.id = course_holes.course_tee_id AND c.created_by = auth.uid()
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM course_tees ct
      JOIN courses c ON c.id = ct.course_id
      WHERE ct.id = course_holes.course_tee_id AND c.created_by = auth.uid()
    )
  );

CREATE POLICY course_holes_participant_read ON course_holes
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM course_tees ct
      JOIN events e ON e.course_tee_id = ct.id
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE ct.id = course_holes.course_tee_id AND lm.user_id = auth.uid()
    )
  );

-- events: members via season → league
CREATE POLICY events_select ON events
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM seasons s
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE s.id = events.season_id AND lm.user_id = auth.uid()
    )
  );

-- event_teams: members via event → season → league
CREATE POLICY event_teams_select ON event_teams
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = event_teams.event_id AND lm.user_id = auth.uid()
    )
  );

-- event_team_members: members via event_team → event → season → league
CREATE POLICY etm_select ON event_team_members
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM event_teams et
      JOIN events e ON e.id = et.event_id
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE et.id = event_team_members.event_team_id AND lm.user_id = auth.uid()
    )
  );

-- event_pairings: members via event → season → league
CREATE POLICY event_pairings_select ON event_pairings
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = event_pairings.event_id AND lm.user_id = auth.uid()
    )
  );

-- scorecard_scans: members via event → season → league
CREATE POLICY scorecard_scans_select ON scorecard_scans
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = scorecard_scans.event_id AND lm.user_id = auth.uid()
    )
  );

-- hole_scores: SELECT + INSERT + UPDATE for league members
-- (assertCanEnterScores in Route Handlers enforces the finer-grained check)
CREATE POLICY hole_scores_select ON hole_scores
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = hole_scores.event_id AND lm.user_id = auth.uid()
    )
  );

CREATE POLICY hole_scores_insert ON hole_scores
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = hole_scores.event_id AND lm.user_id = auth.uid()
    )
  );

CREATE POLICY hole_scores_update ON hole_scores
  FOR UPDATE USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = hole_scores.event_id AND lm.user_id = auth.uid()
    )
  );

-- round_submissions: SELECT + INSERT for league members
CREATE POLICY round_submissions_select ON round_submissions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = round_submissions.event_id AND lm.user_id = auth.uid()
    )
  );

CREATE POLICY round_submissions_insert ON round_submissions
  FOR INSERT WITH CHECK (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = round_submissions.event_id AND lm.user_id = auth.uid()
    )
  );

-- score_conflicts: members via event → season → league
CREATE POLICY score_conflicts_select ON score_conflicts
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = score_conflicts.event_id AND lm.user_id = auth.uid()
    )
  );

-- handicap_history: members of the same league
CREATE POLICY handicap_history_select ON handicap_history
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM league_memberships
      WHERE league_id = handicap_history.league_id AND user_id = auth.uid()
    )
  );

-- pending_nine_hole_differentials: own rows only
CREATE POLICY pending_9h_select ON pending_nine_hole_differentials
  FOR SELECT USING (user_id = auth.uid());

-- skins_results: members via event → season → league
CREATE POLICY skins_results_select ON skins_results
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM events e
      JOIN seasons s ON s.id = e.season_id
      JOIN league_memberships lm ON lm.league_id = s.league_id
      WHERE e.id = skins_results.event_id AND lm.user_id = auth.uid()
    )
  );

-- ledger_entries: members of the same league
CREATE POLICY ledger_entries_select ON ledger_entries
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM league_memberships
      WHERE league_id = ledger_entries.league_id AND user_id = auth.uid()
    )
  );

-- ============================================================
-- PUBLIC READ FUNCTIONS (SECURITY DEFINER)
-- ============================================================
-- These serve unauthenticated visitors (public standings/roster).
-- They never return email or phone regardless of roster_contact_visibility.
-- The standings body is a placeholder — replace in build step 11 with
-- the real points engine from architecture.md §3.3.

-- Computes standings for the most recently started season in this league.
-- Per-hole 1/0.5/0 points (per_hole_1_0.5_0 formula), gross only (no net stroke
-- allocation in SQL). Exact for individual_stroke; best-effort for team formats
-- (the app's internal standings page uses lib/points.ts for full accuracy).
CREATE OR REPLACE FUNCTION public_league_standings(p_league_id UUID)
RETURNS TABLE (
  team_name TEXT,
  points    NUMERIC,
  rank      INTEGER
)
SECURITY DEFINER
SET search_path = public
LANGUAGE sql
STABLE
AS $$
  WITH
    latest_season AS (
      SELECT id
      FROM seasons
      WHERE league_id = p_league_id
      ORDER BY start_date DESC NULLS LAST, id DESC
      LIMIT 1
    ),
    stl AS (
      SELECT st.id, COALESCE(st.name, 'Team ' || st.team_number::text) AS label
      FROM season_teams st
      WHERE st.season_id = (SELECT id FROM latest_season)
    ),
    evts AS (
      SELECT e.id
      FROM events e
      WHERE e.season_id = (SELECT id FROM latest_season)
    ),
    et AS (
      SELECT t.id, t.season_team_id
      FROM event_teams t
      WHERE t.event_id IN (SELECT id FROM evts)
        AND t.no_show = false
    ),
    etm AS (
      SELECT m.event_team_id, m.user_id
      FROM event_team_members m
      WHERE m.event_team_id IN (SELECT id FROM et)
    ),
    pairings AS (
      SELECT ep.event_id, ep.team_a_id, ep.team_b_id
      FROM event_pairings ep
      WHERE ep.event_id IN (SELECT id FROM evts)
        AND ep.team_b_id IS NOT NULL
    ),
    live_scores AS (
      SELECT hs.event_id, hs.user_id, hs.hole_number, hs.strokes
      FROM hole_scores hs
      WHERE hs.event_id IN (SELECT id FROM evts)
        AND hs.is_ghost = false
        AND hs.is_superseded = false
        AND hs.user_id IS NOT NULL
    ),
    hole_pts AS (
      SELECT
        eta.season_team_id AS stid_a,
        etb.season_team_id AS stid_b,
        COUNT(DISTINCT ma.user_id) AS team_a_size,
        COUNT(DISTINCT mb.user_id) AS team_b_size,
        SUM(CASE WHEN sa.strokes < sb.strokes THEN 1.0
                 WHEN sa.strokes > sb.strokes THEN 0.0
                 ELSE 0.5 END) AS raw_pts_a,
        SUM(CASE WHEN sb.strokes < sa.strokes THEN 1.0
                 WHEN sb.strokes > sa.strokes THEN 0.0
                 ELSE 0.5 END) AS raw_pts_b
      FROM pairings p
      JOIN et eta ON eta.id = p.team_a_id
      JOIN et etb ON etb.id = p.team_b_id
      JOIN etm ma ON ma.event_team_id = p.team_a_id
      JOIN etm mb ON mb.event_team_id = p.team_b_id
      JOIN live_scores sa ON sa.event_id = p.event_id AND sa.user_id = ma.user_id
      JOIN live_scores sb ON sb.event_id = p.event_id
                          AND sb.user_id = mb.user_id
                          AND sb.hole_number = sa.hole_number
      GROUP BY eta.season_team_id, etb.season_team_id, p.event_id, p.team_a_id, p.team_b_id
    ),
    aggregated AS (
      SELECT stid_a AS stid,
             SUM(raw_pts_a / GREATEST(team_a_size, 1)) AS pts
      FROM hole_pts GROUP BY stid_a
      UNION ALL
      SELECT stid_b,
             SUM(raw_pts_b / GREATEST(team_b_size, 1)) AS pts
      FROM hole_pts GROUP BY stid_b
    ),
    totals AS (
      SELECT stid, SUM(pts) AS total FROM aggregated GROUP BY stid
    ),
    ranked AS (
      SELECT
        stl.label::text AS team_name,
        COALESCE(t.total, 0)::numeric AS points,
        RANK() OVER (ORDER BY COALESCE(t.total, 0) DESC)::integer AS rank
      FROM stl
      LEFT JOIN totals t ON t.stid = stl.id
    )
  SELECT team_name, points, rank FROM ranked ORDER BY rank, team_name
$$;

-- p_season_id is explicit — never infer "current season" (would produce
-- duplicate rows for users who appeared on different teams across seasons).
CREATE OR REPLACE FUNCTION public_league_roster(p_league_id UUID, p_season_id UUID)
RETURNS TABLE (
  display_name   TEXT,
  team_name      TEXT,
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
$$;

GRANT EXECUTE ON FUNCTION public_league_standings(UUID) TO anon;
GRANT EXECUTE ON FUNCTION public_league_roster(UUID, UUID) TO anon;
