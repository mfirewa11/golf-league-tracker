# Dev Handoff — Golf League App

## Context
Three design docs govern this build. Read them before touching anything:
- `coding-agent-handoff.md` — 65 hard rules, build order, confirmed stack
- `architecture.md` — full data model + core algorithms
- `technical-reference.md` — Postgres DDL, RLS patterns, pseudocode, config table

Do NOT re-litigate settled decisions. Those docs are the source of truth.

---

## Confirmed Stack
- **Next.js 16, App Router**, TypeScript, Tailwind v4
- **UI components:** `@base-ui/react` + CVA variants (see `components/ui/button.tsx` for the pattern)
  - Raw `<input>` elements with Tailwind classes for forms (no separate Input component yet)
  - Forms use React 19 `useActionState` + Server Actions — no client-side fetch for mutations
- **Supabase** (cloud project, not Docker) — Postgres + Auth + Storage
- **Resend** — transactional invite emails only (not Supabase's built-in emailer)
- **npm** (not pnpm/yarn)
- **Vercel** deployment target
- **Provisional app name:** `YourLeagueApp` (grep for this string when a real name is chosen)

---

## Critical Patterns (read these first — they differ from typical Next.js)

### Next.js 16: params and searchParams are Promises
```tsx
// Server Component (async function) — use await
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { tab } = await searchParams
}

// Client Component — use React's use() hook
import { use } from 'react'
export default function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
}
```

### redirect() must be called OUTSIDE try/catch
```typescript
// WRONG — redirect() inside try silently fails
try {
  // ... logic
  redirect('/somewhere') // ❌
} catch { ... }

// RIGHT
try {
  await requireLeagueAdmin(leagueId)
} catch {
  return { error: 'Forbidden' }
}
redirect('/somewhere') // ✅
```

### Supabase join typing — always double-cast through unknown
The Supabase TS client types all joined relations as arrays even for FK joins that return a
single object. TypeScript refuses a direct cast from `X[]` to `X`.
```typescript
// WRONG — TS error: "Conversion of type X[] to type X may be a mistake"
const tee = event.course_tees as CourseTee

// RIGHT
const tee = event.course_tees as unknown as CourseTee | null
```
This applies everywhere: `m.league`, `m.user`, `e.course_tees`, `t.course`, `et.season_teams`, etc.

### Link-as-button (no asChild on @base-ui/react Button)
```tsx
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
<Link href="..." className={cn(buttonVariants({ variant: 'default', size: 'sm' }))}>Label</Link>
```

### Boolean form fields — always select + string transform
```tsx
// In the form
<select name="skins_enabled" defaultValue={String(defaultValues.skins_enabled ?? false)}>
  <option value="true">Yes</option>
  <option value="false">No</option>
</select>

// In Zod schema
skins_enabled: z.string().transform((v) => v === 'true'),
```

### Empty `.in()` guard — Supabase rejects `.in('col', [])`
```typescript
// WRONG — Supabase SDK throws on an empty array
await supabase.from('table').select().in('id', [])

// RIGHT — dummy UUID returns 0 rows, keeps the code path uniform
const ids = teamIds.length ? teamIds : ['00000000-0000-0000-0000-000000000000']
await supabase.from('table').select().in('id', ids)
```

### Auth pattern for mutations
- `createClient()` — reads; respects RLS via user JWT. Use in Server Components.
- `createServiceClient()` — bypasses RLS; required for all admin mutations in Server Actions.

### Server Action signature — direct form vs useActionState
These two signatures are NOT interchangeable. TypeScript will error if you mix them up.
```typescript
// useActionState pattern — use when a Client Component needs to display returned errors/state
export async function myAction(_prev: ActionState, formData: FormData): Promise<ActionState> { ... }
// Used as: const [state, formAction] = useActionState(myAction, undefined)

// Direct form action — use when a Server Component renders the <form> and no error state is needed
export async function myAction(formData: FormData): Promise<void> { ... }
// Used as: <form action={myAction}>
```
If a Server Component form needs to display action errors, extract the form into a Client Component
and use the `useActionState` pattern there (see `app/invite/[token]/_components/accept-form.tsx`
for the pattern).

### Public pages reading league_invites — use createServiceClient()
The RLS policy on `league_invites` requires league membership. An unauthenticated visitor (e.g.
clicking an invite link) is not yet a member, so `createClient()` will return no rows. Always use
`createServiceClient()` to fetch invite data on public-facing pages and in `acceptInviteAction`.

### Server Components cannot use event handlers (onClick, onChange, etc.)
For any interactive element in a Server Component, extract it into a `'use client'` component.
See `app/dashboard/leagues/[leagueId]/invites/_components/copy-button.tsx` for the pattern.

### useTransition for non-navigating Server Action calls from Client Components
When a Client Component calls a Server Action that should NOT trigger a full navigation (e.g.
a per-row lock toggle that just revalidates the page), use `useTransition`:
```tsx
const [pending, startTransition] = useTransition()
function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault()
  const fd = new FormData(e.currentTarget)
  startTransition(() => { myServerAction(fd) })
}
```
See `app/.../pairings/_components/lock-button.tsx` for the pattern.

### season_team_members — never set season_id in application code
The `season_id` column is trigger-populated (`on_season_team_member_insert`). Always omit it from
INSERT payloads. The trigger fires BEFORE INSERT and sets it from the parent `season_teams` row.
Hard rule 58 in `coding-agent-handoff.md`.

---

## Codebase Inventory

```
.env.local                       — NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY,
                                   SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY,
                                   RESEND_FROM_EMAIL (verified Resend sender domain),
                                   NEXT_PUBLIC_SITE_URL (e.g. http://localhost:3000) — (gitignored)
supabase/schema.sql              — full schema (already run in Supabase): 22 tables, 3 triggers,
                                   12 indexes, RLS on all tables, 2 SECURITY DEFINER functions.
                                   Step 11 replaced the 0::NUMERIC,0 placeholder in public_league_standings
                                   with a real CTE implementation (gross per-hole 1/0.5/0, most recent
                                   season, exact for individual_stroke). Re-run that function definition
                                   in Supabase SQL editor — the local file is updated but the live DB is not.
middleware.ts                    — session refresh + redirects (unauth → /login; auth + /login|/signup → /dashboard);
                                   PUBLIC_PATHS includes /login, /signup, /callback, /league (the last one
                                   added in Step 11 to allow unauthenticated access to /league/[leagueId]/public)
lib/supabase/client.ts           — createClient() for browser components
lib/supabase/server.ts           — createClient() for server; createServiceClient() for RLS-bypass writes
lib/dal.ts                       — getUser() (React cache, returns UserProfile|null) + requireUser() (redirects)
lib/utils.ts                     — cn() Tailwind merge helper
lib/scheduler.ts                 — circleMethod(teamIds, round) → circle-method round-robin pairings;
                                   addMinutesToTime(timeStr, minutes) → "HH:MM:SS";
                                   setsEqual(a, b) → boolean; BYE_SENTINEL constant
components/ui/button.tsx         — Button + buttonVariants (CVA); use buttonVariants for Link-as-button
components/events/event-form.tsx — Complex client component for create/edit events; props: seasonId,
                                   leagueId, eventId?, courseTees, defaultValues?, backHref;
                                   exports CourseTee and EventDefaultValues interfaces
app/layout.tsx                   — root layout (Geist font, title: YourLeagueApp)
app/page.tsx                     — redirect → /dashboard
app/(auth)/layout.tsx            — centered card layout for auth pages
app/(auth)/actions.ts            — loginAction (supports ?redirect=), magicLinkAction,
                                   signupAction (supports ?redirect=), logoutAction
app/(auth)/login/page.tsx        — Server Component wrapper; reads searchParams, passes redirectTo to LoginForm
app/(auth)/login/_components/login-form.tsx
                                 — 'use client'; password + magic link tabs; accepts redirectTo prop,
                                   renders hidden redirect input, threads redirect through sign-up link
app/(auth)/signup/page.tsx       — Server Component wrapper; reads searchParams, passes redirectTo to SignupForm
app/(auth)/signup/_components/signup-form.tsx
                                 — 'use client'; display_name + email + password; accepts redirectTo prop,
                                   renders hidden redirect input, threads redirect through sign-in link
app/(auth)/callback/route.ts     — /callback: exchanges Supabase code → session → /dashboard
app/dashboard/layout.tsx         — shared header for all /dashboard/* routes (logo + Courses nav link + display_name + sign-out)
app/dashboard/page.tsx           — /dashboard: league list (RLS via createClient); "New League" link
app/dashboard/leagues/actions.ts — Server Actions: createLeagueAction, updateLeagueAction,
                                   createSeasonAction, createEventAction, updateEventAction,
                                   createInviteAction, revokeInviteAction, acceptInviteAction;
                                   helpers: requireLeagueAdmin, leagueIdForSeason, leagueIdForEvent,
                                   buildEventPayload, parseEventFormData, getSiteUrl
app/dashboard/leagues/new/page.tsx
                                 — create league form (name, roster_contact_visibility, score_entry_permission)
app/dashboard/leagues/[leagueId]/page.tsx
                                 — league home: tab nav (seasons/members/settings); header buttons:
                                   "Public page ↗" (all members), "Treasury", "Manage invites" (admin);
                                   params + searchParams both awaited as Promises.
                                   MembersTab (Step 11): shows Name, Team (most recent season), Email,
                                   Phone (both gated by roster_contact_visibility), Role, Handicap, Edit
                                   link (admin). Team name via two-query approach: season_team_members
                                   → season_teams for the most recent season (maybeSingle() on the
                                   seasons query — not single() — so it doesn't throw when no seasons exist).
app/dashboard/leagues/[leagueId]/_components/league-settings-form.tsx
                                 — 'use client' settings form; useActionState(updateLeagueAction)
app/dashboard/leagues/[leagueId]/invites/page.tsx
                                 — admin-only; lists all invites (pending/accepted/revoked) with status
                                   badges, expiry, copyable link URL, and per-invite Revoke form;
                                   uses createServiceClient() to read invites (RLS bypass needed)
app/dashboard/leagues/[leagueId]/invites/_components/copy-button.tsx
                                 — 'use client'; clipboard copy button used by invites list page
app/dashboard/leagues/[leagueId]/invites/new/page.tsx
                                 — 'use client' with use(params); role select + optional email;
                                   useActionState(createInviteAction); redirects to invites list on success
app/dashboard/leagues/[leagueId]/seasons/new/page.tsx
                                 — create season form; 'use client' with use(params)
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/page.tsx
                                 — season home: events table + "New Event" for admins + "Manage teams" link
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/events/new/page.tsx
                                 — admin-only; fetches course tees + last event for pre-fill;
                                   computes next_event_number; delegates to <EventForm>
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/events/[eventId]/page.tsx
                                 — admin: edit form via <EventForm> + "View/manage pairings" link;
                                   member: read-only EventSummary dl + "View pairings" link
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/teams/actions.ts
                                 — Server Actions: createTeamAction (useActionState),
                                   addTeamMemberAction, removeTeamMemberAction (both direct void actions);
                                   helper: requireAdminForSeason; never sets season_id on season_team_members
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/teams/page.tsx
                                 — Server Component; fetches teams + members + unassigned league members;
                                   per-team add-member select (only unassigned members shown);
                                   remove-member form per member; CreateTeamForm below list
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/teams/_components/create-team-form.tsx
                                 — 'use client'; useActionState(createTeamAction); team_number + name inputs
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/events/[eventId]/pairings/actions.ts
                                 — Server Actions: generatePairingsAction (upserts event_teams from
                                   season_teams, counts compatible prior events for rotation round,
                                   runs circleMethod on unlocked teams, assigns slot indices, inserts
                                   new pairings with computed tee times; deletes existing unlocked first);
                                   togglePairingLockAction (flips locked boolean)
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/events/[eventId]/pairings/page.tsx
                                 — Server Component; fetches event_teams + event_pairings;
                                   shows pairings table with tee times and per-row lock toggles;
                                   "Generate pairings"/"Regenerate unlocked" button (admin only);
                                   handles no-teams and no-pairings empty states
app/dashboard/leagues/[leagueId]/seasons/[seasonId]/events/[eventId]/pairings/_components/lock-button.tsx
                                 — 'use client'; useTransition + togglePairingLockAction;
                                   lock/unlock icon button per pairing row
lib/score-entry.ts               — assertCanEnterScores(userId, eventId, pairingId): checks
                                   league membership, score_entry_permission, and pairing team
                                   membership; throws on failure; called by all hole_scores writers
app/api/hole-score/route.ts      — Route Handler: POST upserts hole_scores (insert or update
                                   with was_corrected/edited_by/edited_at audit trail); DELETE
                                   removes a score row (used by undo-to-empty)
app/.../events/[eventId]/score-entry/[pairingId]/actions.ts
                                 — submitRoundAction(_prev, formData): inserts round_submissions;
                                   idempotent (23505 unique-violation = already submitted = success)
app/.../events/[eventId]/score-entry/[pairingId]/page.tsx
                                 — Server Component; loads event, pairing, teams/members,
                                   course_holes, existing hole_scores + round_submissions;
                                   enforces access; passes typed props to <ScorecardGrid>
app/.../events/[eventId]/score-entry/[pairingId]/_components/scorecard-grid.tsx
                                 — 'use client'; full interactive grid: numpad 1-10 + 11+ stepper,
                                   per-cell save state (pending/saved/failed dot indicators),
                                   exponential backoff retry + reconnect retry, undo stack,
                                   front/back 9 toggle, OUT/IN/TOTAL, per-player submit button
app/dashboard/courses/actions.ts — Server Actions: createCourseAction, updateCourseAction,
                                   createTeeAction, updateTeeAction, upsertHolesAction;
                                   helper: requireCourseOwner (fetches created_by via service client,
                                   throws if user.id doesn't match — must precede every mutation)
app/dashboard/courses/page.tsx   — list user's own courses (createClient, filter eq('created_by', user.id))
app/dashboard/courses/new/page.tsx
                                 — 'use client'; useActionState(createCourseAction); name input
app/dashboard/courses/[courseId]/page.tsx
                                 — Server Component; await params; ownership check → redirect; lists tees
app/dashboard/courses/[courseId]/edit/page.tsx
                                 — Server Component; fetches course; ownership check; renders <EditCourseForm>
app/dashboard/courses/[courseId]/edit/_components/edit-course-form.tsx
                                 — 'use client'; useActionState(updateCourseAction); hidden course_id input
app/dashboard/courses/[courseId]/tees/new/page.tsx
                                 — 'use client'; use(params); useActionState(createTeeAction);
                                   fields: holes_count select (18/9), name, course_rating, slope_rating,
                                   optional front9/back9 rating+slope pairs; hidden course_id input
app/dashboard/courses/[courseId]/tees/[teeId]/page.tsx
                                 — Server Component; double-cast join: tee?.courses as unknown as {...} | null;
                                   shows ratings summary dl + holes table; "Edit holes"/"Enter holes" button
app/dashboard/courses/[courseId]/tees/[teeId]/edit/page.tsx
                                 — Server Component; join + ownership check; renders <EditTeeForm>
app/dashboard/courses/[courseId]/tees/[teeId]/edit/_components/edit-tee-form.tsx
                                 — 'use client'; useActionState(updateTeeAction); hidden course_id + tee_id;
                                   all rating fields pre-filled; optional fields: defaultValue={val ?? ''}
app/dashboard/courses/[courseId]/tees/[teeId]/holes/page.tsx
                                 — Server Component; fetches existing holes; holesCount = existingCount > 0
                                   ? existingCount : (holesParam === '9' ? 9 : 18); renders <HoleEntryForm>
app/dashboard/courses/[courseId]/tees/[teeId]/holes/_components/hole-entry-form.tsx
                                 — 'use client'; useActionState(upsertHolesAction); hidden tee_id, course_id,
                                   holes_count; input names par_N and stroke_index_N; aria-invalid on errors
app/invite/[token]/page.tsx      — public (no auth required); Server Component; fetches invite via
                                   createServiceClient() (RLS bypass — visitor not yet a member);
                                   logged-in users see <AcceptForm>; guests see signup + login links
                                   with ?redirect= param; expired/invalid invites show a message
app/invite/[token]/_components/accept-form.tsx
                                 — 'use client'; useActionState(acceptInviteAction); shows error state
                                   if accept fails, pending state while submitting
lib/handicap.ts                  — courseHandicap(index, slope), escCap(courseHcp, strokes, par),
                                   handicapDifferential(ags, cr, slope), computeIndexFromPool(diffs[]),
                                   runHandicapEngine(leagueId, scoringUserId, attributedUserId, eventId).
                                   Source of truth for all net-score and handicap computations —
                                   import from here; do not re-implement inline.
lib/points.ts                    — computeSeasonStandings(seasonId, leagueId): bulk-loads all season
                                   data (11 queries), computes per-pairing points for all formats.
                                   Exports StandingsRow. This is the single source of truth for all
                                   standings — do NOT write a second divergent points calculation.
lib/skins.ts                     — computeAndPersistSkins(eventId, leagueId): idempotent skins engine;
                                   handles gross/net/both/team; upserts skins_results on
                                   UNIQUE(event_id, hole_number, basis); deletes+re-inserts ledger rows.
app/.../events/[eventId]/leaderboard/page.tsx
                                 — Server Component; loads event, tee (slope variants), course_holes,
                                   event_teams, event_team_members, league_memberships, hole_scores,
                                   round_submissions; computes gross+net rows; passes to LeaderboardClient.
app/.../events/[eventId]/leaderboard/_components/leaderboard-client.tsx
                                 — 'use client'; 30s polling via setInterval(router.refresh, 30_000);
                                   gross/net toggle (hidden for scramble); rank/player/score-to-par/thru;
                                   "F" finished (round_submissions row exists, hard rule 43).
app/.../members/[userId]/handicap/page.tsx
                                 — admin-only Server Component; current index card + status badge;
                                   set/clear override panel; round history table (faded uncounted rows).
app/.../members/[userId]/handicap/actions.ts
                                 — setHandicapOverrideAction (copies value into league_handicap_index,
                                   sets handicap_status='admin_assigned'); clearHandicapOverrideAction
                                   (flips handicap_status FIRST, then rpc('recompute_league_handicap') —
                                   order is critical, hard rule 42).
app/.../members/[userId]/handicap/_components/set-override-form.tsx
                                 — 'use client'; useActionState(setHandicapOverrideAction).
app/.../seasons/[seasonId]/standings/page.tsx
                                 — Server Component; calls computeSeasonStandings; rank/team/points/
                                   back/W table; uses display_name as label for individual_stroke leagues.
app/.../events/[eventId]/skins/page.tsx
                                 — Server Component; per-hole results table, payout, carry-over notes;
                                   treasury summary sorted by payout; "Skins disabled" if !skins_enabled;
                                   admin-only Calculate button (CalculateButton client component).
app/.../events/[eventId]/skins/actions.ts
                                 — calculateSkinsAction(_prev, formData): admin-only; calls
                                   computeAndPersistSkins; revalidates skins page.
app/.../events/[eventId]/skins/_components/calculate-button.tsx
                                 — 'use client'; useActionState(calculateSkinsAction); shows
                                   "Calculate" / "Recalculate" / "Calculating…" states with error display.
app/.../events/[eventId]/conflicts/actions.ts
                                 — 'use server'; resolveConflictAction(_prev, formData): admin-only;
                                   validates conflict is open + belongs to this event; validates
                                   winning_hole_score_id is one of the two sources; updates
                                   score_conflicts (winning_hole_score_id, status='resolved',
                                   resolved_by, resolved_at); flips losing row is_superseded=true,
                                   winning row is_superseded=false (never deletes — audit trail);
                                   if counts_toward_handicap=true AND user_id IS NOT NULL AND
                                   handicap_history row exists → re-runs runHandicapEngine;
                                   revalidates conflicts page + event detail page.
app/.../events/[eventId]/conflicts/page.tsx
                                 — admin-only Server Component; non-admins redirect to event page;
                                   batch-loads open score_conflicts ordered by hole_number; all
                                   referenced hole_scores (strokes + edited_at) in one .in() query;
                                   user display_names in one .in() query; renders per-conflict cards
                                   with ScoreCard components and <ResolveForm>; empty state:
                                   "No open conflicts for this event."
app/.../events/[eventId]/conflicts/_components/resolve-form.tsx
                                 — 'use client'; useActionState(resolveConflictAction); single
                                   <form> with two submit buttons sharing name="winning_hole_score_id"
                                   but different values (sourceAId vs sourceBId) — clicked button's
                                   value wins; error state display; disabled={pending}.
app/.../leagues/[leagueId]/treasury/page.tsx
                                 — Server Component; league balance header (duesIn−skinsOut+adj);
                                   per-member balance table (duesIn/skinsWon/adj/net); admin
                                   AddEntryForm; full ledger log with type badges + per-row delete.
app/.../leagues/[leagueId]/treasury/actions.ts
                                 — addLedgerEntryAction(_prev, formData): admin-only; dues_in/adjustment;
                                   deleteLedgerEntryAction: filters .neq('type','skins_payout') at DB
                                   level — skins entries are never manually deletable.
app/.../treasury/_components/add-entry-form.tsx
                                 — 'use client'; useActionState(addLedgerEntryAction); member select,
                                   type select, amount, note fields; shows "Entry added." on success.
app/.../treasury/_components/delete-entry-button.tsx
                                 — 'use client'; useTransition; calls deleteLedgerEntryAction directly.
app/league/[leagueId]/public/page.tsx
                                 — Unauthenticated public page (no auth required; /league in PUBLIC_PATHS).
                                   Server Component; uses createServiceClient() for all data.
                                   Standings: calls computeSeasonStandings(seasonId, leagueId) directly
                                   (TypeScript engine, accurate for all formats — NOT the SQL function).
                                   Roster: calls service.rpc('public_league_roster', {p_league_id, p_season_id})
                                   (SECURITY DEFINER, works with service client as well as anon client).
                                   Season picker via ?season= query param; defaults to most recent season.
                                   Shows "Powered by YourLeagueApp" footer.
```

---

## Supabase Configuration (all done — for reference only)
- Schema SQL run in SQL editor: ✅
- Authentication → URL Configuration:
  - Site URL: `http://localhost:3000`
  - Redirect URLs: `http://localhost:3000/callback`
  *(Update both to production URL when deploying to Vercel)*

---

## Build Status — v1 COMPLETE

All 12 build steps are done. `next build` passes with zero TypeScript errors across all 33 routes.

**One pending deployment action:** `public_league_standings` in `supabase/schema.sql` was updated in
Step 11 with a real CTE implementation. The local file is updated but **the live Supabase database still
has the old placeholder body** (`0::NUMERIC, 0`). Re-run the function definition in the Supabase SQL
editor before going to production. The public standings page at `/league/[leagueId]/public` calls
`computeSeasonStandings()` (TypeScript) directly and is not affected — only the SQL function is stale.

**Next steps (post-v1, not yet designed):** deployment to Vercel + Supabase production URLs; real app
name (replace every occurrence of `YourLeagueApp`); OCR scorecard scanning; native mobile app.

---

## Build Progress

### ✅ Step 1 — Schema + RLS
Done. SQL run in Supabase. See `supabase/schema.sql`.

### ✅ Step 2 — Auth
Done. `/login`, `/signup`, `/callback`, `lib/dal.ts` all working.
Supabase URL config updated manually (confirmed).

### ✅ Step 3a — League / Season / Event CRUD
Done. All routes live; `next build` passed with zero TypeScript errors.

```
/dashboard                                                              ✅ league list
/dashboard/leagues/new                                                  ✅ create form
/dashboard/leagues/[leagueId]                                           ✅ tab nav (seasons/members/settings)
/dashboard/leagues/[leagueId]/seasons/new                               ✅ create form
/dashboard/leagues/[leagueId]/seasons/[seasonId]                        ✅ events table + Teams link
/dashboard/leagues/[leagueId]/seasons/[seasonId]/events/new             ✅ full event create form
/dashboard/leagues/[leagueId]/seasons/[seasonId]/events/[eventId]       ✅ edit (admin) / read (member) + Pairings link
```

### ✅ Step 3b Part A — League Invites
Done. `next build` passed with zero TypeScript errors.

```
/dashboard/leagues/[leagueId]/invites                                   ✅ invite list (admin only)
/dashboard/leagues/[leagueId]/invites/new                               ✅ generate invite form
/invite/[token]                                                         ✅ public accept page
```

Actions live in `app/dashboard/leagues/actions.ts`:
- `createInviteAction` — inserts invite, sends Resend email if `invited_email` provided
- `revokeInviteAction(formData)` — plain `(formData) => void` signature (direct form action, not useActionState)
- `acceptInviteAction(_prev, formData)` — useActionState signature; validates token via `createServiceClient()`,
  inserts membership, marks invite accepted, redirects to league page

Auth actions updated: `loginAction` and `signupAction` both support a `?redirect=` param — validated
to start with `/` before using. Login and signup pages are now Server Component wrappers that read
`searchParams` and pass `redirectTo` to extracted `'use client'` form components.

### ✅ Step 3b Part B — Course Portfolio

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/courses                                    ✅ list user's own courses
/dashboard/courses/new                                ✅ create course (name)
/dashboard/courses/[courseId]                         ✅ course detail: tees list
/dashboard/courses/[courseId]/edit                    ✅ edit course name
/dashboard/courses/[courseId]/tees/new                ✅ add tee (name, ratings, 9/18 holes, optional front/back 9 ratings)
/dashboard/courses/[courseId]/tees/[teeId]            ✅ tee detail: ratings summary + holes table
/dashboard/courses/[courseId]/tees/[teeId]/edit       ✅ edit tee fields
/dashboard/courses/[courseId]/tees/[teeId]/holes      ✅ bulk hole entry (par + stroke_index, 18 or 9 rows)
```

Actions live in `app/dashboard/courses/actions.ts`:
- `createCourseAction` — inserts course (created_by = user.id), redirects to course detail
- `updateCourseAction` — verifies ownership, updates name, redirects to course detail
- `createTeeAction` — verifies ownership, inserts tee, redirects to `/holes?holes=N` (holes_count from form select, 9 or 18; NOT saved to DB)
- `updateTeeAction` — verifies ownership, updates tee ratings, redirects to tee detail
- `upsertHolesAction` — verifies ownership, validates par (3–6) and stroke_index (1–18) per hole, validates stroke_index uniqueness, bulk upserts via `onConflict: 'course_tee_id,hole_number'`, redirects to tee detail

Key implementation notes:
- All mutations use `createServiceClient()` + explicit `courses.created_by = user.id` check in `requireCourseOwner()` — do NOT rely on RLS alone for writes
- Hole count: on new tee redirect uses `?holes=N`; on subsequent `/holes` visits, derives count from existing `course_holes` row count (takes precedence over URL param)
- `course_tees` has no `holes_count` column — the form collects it only to drive the redirect; it is never saved to the DB
- "Courses" nav link added to `app/dashboard/layout.tsx` between logo and user section

### ✅ Step 4 — Round-Robin Scheduler

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/leagues/[leagueId]/seasons/[seasonId]/teams                  ✅ team management (create teams, assign/remove members)
/dashboard/leagues/[leagueId]/seasons/[seasonId]/events/[eventId]/pairings  ✅ generate pairings, lock/unlock
```

Implementation notes:
- `lib/scheduler.ts` — `circleMethod(teamIds, round)` implements the standard circle method.
  Odd team counts get a `BYE_SENTINEL` added automatically; bye slot rotates naturally.
  `round` = count of compatible prior events (same season, format, team_size, season_team roster).
  Rotation state is stateless — derived fresh every call by querying `event_pairings` history.
- `generatePairingsAction`:
  1. Upserts `event_teams` from `season_teams` (checks existing first; no DB upsert constraint on this pair)
  2. Counts compatible prior events via N+1 queries (fine at this scale)
  3. Locked pairings survive — only unlocked teams are passed to `circleMethod`
  4. Slot indices: locked pairings keep theirs; new pairings fill gaps in 0..totalPairings-1
  5. Tee times computed via `addMinutesToTime(tee_time_start, slot * interval)`
  6. Deletes all unlocked pairings, then batch-inserts new rows
- `season_team_members` inserts omit `season_id` — trigger sets it (hard rule 58)
- Lock toggle uses `useTransition` in the client component (avoids full navigation on submit)
- Teams page shows unassigned members count in an amber notice; per-team add-member select only
  shows members not yet on any team in the season

---

### ✅ Step 5 — Manual Score Entry

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/.../events/[eventId]/pairings                                ✅ "Enter scores" link added per pairing row
/dashboard/.../events/[eventId]/score-entry/[pairingId]                 ✅ score entry screen
```

New files:
- `lib/score-entry.ts` — `assertCanEnterScores(userId, eventId, pairingId)`: checks league
  membership, `score_entry_permission`, and pairing membership. Called by every handler
  writing to `hole_scores` — never inline this check.
- `app/api/hole-score/route.ts` — Route Handler: `POST` upserts a score (insert or
  update-with-audit-trail); `DELETE` removes a score (called by undo-to-empty). Both call
  `assertCanEnterScores` before touching the DB.
- `app/.../score-entry/[pairingId]/actions.ts` — `submitRoundAction`: writes
  `round_submissions`. Idempotent — Postgres unique-violation (code `23505`) is treated as
  success, not an error.
- `app/.../score-entry/[pairingId]/page.tsx` — Server Component: loads event, pairing,
  teams/members, course holes, existing scores, existing submissions; enforces access.
- `app/.../score-entry/[pairingId]/_components/scorecard-grid.tsx` — `'use client'`
  component. Features: tap-to-select numpad 1–10 plus "11+" stepper (11–20), per-cell
  `saved`/`pending`/`failed` save state (dot indicators), exponential backoff retry
  (2s/4s/8s/16s/32s, 5 attempts, then persistent `failed` requiring manual tap-to-retry),
  reconnect listener retries all pending/failed cells on `window` `'online'` event,
  session-local undo stack (hidden when empty; undo-to-null calls DELETE endpoint),
  front/back 9 toggle for 18-hole events (single grid for 9-hole), OUT/IN/TOTAL summary
  columns (18-hole only), per-player "Submit round" button (disabled until all holes filled),
  color-coded cells (eagle blue / birdie green / par / bogey amber / double+ red).

Implementation notes:
- `assertCanEnterScores` signature is `(userId, eventId, pairingId)` — three args, not two.
  The pairingId is needed to check the user is in one of the pairing's teams.
- Score entry URL is scoped per-pairing:
  `.../events/[eventId]/score-entry/[pairingId]`. Admins can access any pairing;
  non-admins are redirected if not in the pairing's teams.
- hole_scores write pattern is enforced on the client — `individual_stroke` sends `user_id`
  only; `scramble` sends `event_team_id` only; `best_ball`/`team_stroke` send both.
- `round_submissions` write pattern is user_id-only for individual-ball formats,
  event_team_id-only for scramble — never both (hard rule 64). The two partial unique indexes
  enforce this in the DB.
- Supabase TS client rejects a union-type insert payload. Fix: use a ternary that calls
  `.insert(...)` separately for each branch, not a variable holding the union.
  ```typescript
  // WRONG — TS error on union payload
  const payload = userId ? { event_id, user_id } : { event_id, event_team_id }
  await service.from('round_submissions').insert(payload)

  // RIGHT — two separate insert calls
  const { error } = userId
    ? await service.from('round_submissions').insert({ event_id, user_id, submitted_by })
    : await service.from('round_submissions').insert({ event_id, event_team_id, submitted_by })
  ```

### ✅ Step 6 — Event Leaderboard

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/.../events/[eventId]/leaderboard                             ✅ leaderboard page
```

"Leaderboard →" link added to the event detail page (both admin and member views) and to the
pairings page header.

New files:
- `app/.../events/[eventId]/leaderboard/page.tsx` — Server Component: loads event, course tee
  (slope_rating + front9/back9 variants), course_holes (par + stroke_index), event_teams,
  event_team_members (with display names), league_memberships (handicap indexes), hole_scores,
  round_submissions; computes gross and net leaderboard rows and passes to LeaderboardClient.
- `app/.../events/[eventId]/leaderboard/_components/leaderboard-client.tsx` — `'use client'`
  component. Features: 30-second polling via `useRouter().refresh()`, gross/net toggle (hidden
  for scramble — no team handicap allowance in v1), ranked table (rank / player / score-to-par /
  raw total / thru), "F" for finished (round_submissions row exists), hole count for in-progress,
  "—" for not started.

Implementation notes:
- **Polling pattern:** `useEffect(() => { const id = setInterval(() => router.refresh(), 30_000); return () => clearInterval(id) }, [router])` — triggers the server component to re-fetch on the server; no separate API route needed.
- **Finished state** is strictly `round_submissions` row existence — hole-count completeness is NOT used (hard rule 43).
- **Net score per hole:** `grossStrokes - strokesReceivedOnHole(courseHandicap, strokeIndex)` using `course_holes.stroke_index`. Players with no `league_handicap_index` (null) show gross score under the net toggle — the column just has no strokes-received adjustment until Step 7 populates indexes.
- **Slope selection for 9-hole events** follows `ratingForEvent` logic: dedicated 9-hole course → use `slope_rating`; 18-hole tee front nine → `front9_slope_rating ?? slope_rating`; back nine → `back9_slope_rating ?? slope_rating`.
- **Scramble hole scores** are identified by `user_id === null AND event_team_id = X` — the filter matters because best_ball/team_stroke rows for the same event have user_id set.
- **Empty `.in()` guard:** Supabase rejects `.in('col', [])`. Pass a dummy UUID `['00000000-0000-0000-0000-000000000000']` when the ID list is empty rather than skipping the query with a conditional — keeps the code path uniform.

### ✅ Step 7 — Handicap Engine

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/leagues/[leagueId]/members/[userId]/handicap               ✅ admin override page
```

Members tab now shows admin "Edit" link per member row → handicap override page.
`override` badge added alongside `provisional` in the handicap column.

New files:
- `lib/handicap.ts` — exported pure helpers (`courseHandicap`, `escCap`,
  `handicapDifferential`, `computeIndexFromPool`) + main async engine
  `runHandicapEngine(leagueId, scoringUserId, attributedUserId, eventId)`.
- `app/.../members/[userId]/handicap/page.tsx` — admin-only Server Component:
  current index card with status badge, set/clear override panel, full round
  history table (gross / AGS / differential / index-after, faded for uncounted rows).
- `app/.../members/[userId]/handicap/actions.ts` — `setHandicapOverrideAction`
  (copies value into `league_handicap_index`, sets `handicap_status = 'admin_assigned'`);
  `clearHandicapOverrideAction` (flips status first, then calls
  `service.rpc('recompute_league_handicap', {...})` — order is critical per hard rule 42).
- `app/.../members/[userId]/handicap/_components/set-override-form.tsx` — `'use client'`
  form using `useActionState`.

Modified files:
- `app/.../score-entry/[pairingId]/actions.ts` — `submitRoundAction` now calls
  `triggerHandicap()` after a first-time submission (`!error`). Scramble skipped (no
  `user_id`). Sub attribution: looks up `event_team_members.is_sub` / `sub_for_user_id`
  then applies `sub_scoring_rule` to pick `attributedUserId` before calling
  `runHandicapEngine`. Engine errors are `.catch(console.error)` — never block the submission.
- `app/.../leagues/[leagueId]/page.tsx` — `MembersTab` gains `isAdmin` prop; admin
  "Edit" link per row; `override` status badge.

Implementation notes:
- **DB trigger already handles `league_memberships.league_handicap_index` sync.**
  `on_handicap_history_change` fires after every `handicap_history` upsert and calls
  `recompute_league_handicap` — the app never updates `league_handicap_index` directly
  (except the override set path, which writes it as part of the override update).
- **`resulting_handicap_index` in `handicap_history`** is pre-computed by the app using
  the same best-8-of-last-20 algorithm as the trigger: fetch last 19 qualifying diffs,
  prepend the new one if counted, sort ascending, take best min(8, n), average × 0.96.
- **9-hole combining** uses `pending_nine_hole_differentials`. If a pending row exists for
  the player, combine (pending.differential + new), write to `handicap_history`, delete
  pending. Otherwise store the new differential as the pending row. Unmatched 9-hole
  differentials stay pending indefinitely (simplified — no WHS estimation, per hard rule 19).
- **Default handicap index for new players** (no index yet): 36.0 used for Course Handicap
  conversion so ESC capping runs sensibly before any history exists.
- **`courseHandicap` exported from `lib/handicap.ts`** — the leaderboard (Step 6) already
  inlines its own net-score helpers; future refactor can import from here instead.
- **Zod v4**: `.errors` does not exist on `ZodError` — use `.issues[0]?.message` instead.

### ✅ Step 8 — Points / Season Standings Engine

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/.../seasons/[seasonId]/standings                             ✅ season standings page
```

New files:
- `lib/points.ts` — `computeSeasonStandings(seasonId, leagueId)`: loads all season data in
  bulk (11 queries, no per-row N+1), then computes per-pairing points for every format.
  Handles: `individual_stroke` (player vs player), `best_ball` (min of individual scores),
  `team_stroke combined` (sum per hole), `team_stroke matched` (paired by creation order,
  `short_handed_points_rule` on unequal counts), `scramble` (team vs team, gross only).
  Bye (`team_b_id = null`) → no points. No-show → `forfeit_full_points` or `voided`.
  Net scoring uses `courseHandicap` from `lib/handicap.ts` + `stroke_index` from
  `course_holes`. Exports `StandingsRow` type.
- `app/.../seasons/[seasonId]/standings/page.tsx` — Server Component (no polling — standings
  are season-level, not a live event). Shows: rank / team label / points / back / W (events
  played, excludes byes). For 1-person teams (individual_stroke leagues), uses the player's
  display_name as the primary label instead of "Team N".

Modified files:
- `app/.../seasons/[seasonId]/page.tsx` — added "View standings" link above "Manage teams".

Implementation notes:
- **`event_team_members` has no `created_at` and no position column** — "creation order" for
  `team_stroke matched` mode uses Postgres natural (heap) order, which is insertion order in
  practice. Not guaranteed; acceptable for v1 per the architecture's "deliberate simplification"
  note. If matched-mode ordering becomes a problem, add a `position` column in a later migration.
- **`computeSeasonStandings` is the source of truth** for points used by the season standings
  page. Step 11 must replace the `0::NUMERIC, 0` placeholder in `public_league_standings`
  (Supabase SQL function) with a query that calls the same algorithm — do NOT write a second
  divergent points calculation.
- **No gross/net toggle on the standings page** — `points_scoring_basis` is per-event, already
  baked into each event's computed totals. The season total is a single number, not a viewer
  preference. Unlike the event leaderboard, no toggle is needed or appropriate here.

### ✅ Step 9 — Skins Engine

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/.../events/[eventId]/skins                                   ✅ skins results page
```

New files:
- `lib/skins.ts` — `computeAndPersistSkins(eventId, leagueId)`: idempotent engine; reads live
  hole scores (is_ghost=false, is_superseded=false via liveScoreRows equivalent); processes
  holes sequentially maintaining runningCarryCount; upserts `skins_results` on
  `UNIQUE(event_id, hole_number, basis)`; deletes then re-inserts skins_payout ledger entries
  (prevents duplicates on recalc). Handles all four `skins_basis` values: `gross`/`net`/`team`
  (and `both` = gross + net independently). `void_hole` does NOT increment carry count (only
  `carry_over` does); payout = `skins_buyin_amount × (carry_over_count + 1)`.
  Team-basis payout splits equally among members, one `ledger_entries` row per member.
- `app/.../events/[eventId]/skins/actions.ts` — `calculateSkinsAction(_prev, formData)`:
  admin-only; calls `computeAndPersistSkins`; revalidates skins page.
- `app/.../events/[eventId]/skins/_components/calculate-button.tsx` — `'use client'`;
  `useActionState(calculateSkinsAction)`; shows "Calculate skins" / "Recalculate skins" /
  "Calculating…" states with error display.
- `app/.../events/[eventId]/skins/page.tsx` — Server Component: loads event settings,
  skins_results, ledger_entries, user/team labels; shows per-hole results table with winner,
  payout, and carry-over notes; treasury summary sorted by payout descending; "Skins disabled"
  message if skins_enabled=false; admin-only Calculate button.

Modified files:
- `app/.../score-entry/[pairingId]/actions.ts` — `submitRoundAction` now fires
  `computeAndPersistSkins(event_id, league_id).catch(console.error)` after every submission
  (not just first; skins engine is idempotent). No-ops when skins_enabled=false.
- `app/.../events/[eventId]/page.tsx` — "Skins →" link added to both admin and member views,
  conditionally rendered when `event.skins_enabled = true`.

Implementation notes:
- **Skins engine is called per-submission** (fire-and-forget, same pattern as handicap engine)
  so results populate as rounds come in, even before all are submitted. The admin's manual
  "Recalculate" button handles corrections or running after all rounds are in.
- **`skins_basis = 'both'`** runs `runSkinsForBasis` twice in sequence — once for `'gross'`,
  once for `'net'`. Each run upserts rows tagged with its specific basis; `'both'` never
  appears as a `basis` value on any `skins_results` row (hard rule 39).
- **Net scoring**: pre-fetches all `league_memberships` and `course_holes` in bulk before the
  hole loop; no N+1 queries inside the loop (hard rule 65).
- **Team payout split**: `FLOOR(totalPayout / members.length * 100) / 100` per member
  (round down to nearest cent; fractional remainder not recorded — informal treasury tracking).
  Requires `membersByTeam` map pre-fetched from `event_team_members`.

### ✅ Step 10 — Treasury Ledger

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/leagues/[leagueId]/treasury                                  ✅ treasury page
```

"Treasury" button added to league home page header (visible to all members; next to "Manage invites").

New files:
- `app/.../leagues/[leagueId]/treasury/actions.ts` — `addLedgerEntryAction(_prev, formData)`:
  admin-only; inserts `dues_in` or `adjustment` into `ledger_entries`; returns `{ success: true }`;
  `deleteLedgerEntryAction(formData)`: direct void action; deletes non-`skins_payout` entries only.
- `app/.../treasury/_components/add-entry-form.tsx` — `'use client'`; `useActionState(addLedgerEntryAction)`;
  grid of four fields (Member, Type, Amount, Note). Shows "Entry added." on `{ success: true }`.
- `app/.../treasury/_components/delete-entry-button.tsx` — `'use client'`; `useTransition`;
  calls `deleteLedgerEntryAction` directly; rendered only for non-`skins_payout` rows.
- `app/.../treasury/page.tsx` — Server Component: verifies membership; loads all `ledger_entries` +
  member names + event refs; computes per-member totals (duesIn/skinsWon/adjustments/net); renders:
  (1) header with league-level balance (`duesIn − skinsOut + adj`),
  (2) per-member balance table (Name | Dues In | Skins Won | Adj | Net),
  (3) admin-only `<AddEntryForm>`,
  (4) full ledger log with type badges, amounts, event refs, per-row delete for admins.

Modified files:
- `app/.../leagues/[leagueId]/page.tsx` — "Treasury" link button added to header for all members.

Implementation notes:
- **`skins_payout` entries are never manually deletable** — delete action filters
  `.neq('type', 'skins_payout')` at DB level; delete button hidden in UI for those rows.
- **Net column**: `net = skinsWon + adjustments − duesIn`. Positive (green) = net recipient;
  negative (amber) = net contributor. Explained inline below the balance table.
- **League-level treasury balance**: `duesIn − skinsOut + adj` shown in header.
- **All members appear** in the balance summary even with zero entries (shows "—" columns).
- **`dues_in` amounts are always positive** by form convention; `adjustment` can be negative
  (Zod allows any number — no sign constraint at schema level).

### ✅ Step 11 — Roster View + public standings/roster functions

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/leagues/[leagueId]  (members tab)                           ✅ expanded roster
/league/[leagueId]/public                                               ✅ public page (no auth)
```

**11a** — Members tab in `app/dashboard/leagues/[leagueId]/page.tsx` expanded:
- Added **Team** column (most recent season's team assignment; two-query approach:
  `season_team_members` filtered by `season_id`, then `season_teams` by id list).
- Added **Phone** column; both Phone and Email shown only when `showContact` is true
  (controlled by `roster_contact_visibility` — same gate as before for Email).
- Used `maybeSingle()` on the seasons query (not `single()`) — `single()` throws if no
  rows exist; `maybeSingle()` returns null safely.

**11b** — New unauthenticated page at `/league/[leagueId]/public`:
- Middleware updated: `/league` added to `PUBLIC_PATHS` so unauthed visitors aren't
  redirected to `/login`.
- Standings: calls `computeSeasonStandings(seasonId, leagueId)` directly (TypeScript,
  accurate for all formats). Does NOT call the SQL `public_league_standings` function —
  the TypeScript engine is already the right tool and avoids a redundant SQL implementation.
- Roster: calls `service.rpc('public_league_roster', {...})`. The `SECURITY DEFINER`
  function works with `createServiceClient()` just as well as with an anon client.
- Season picker via `?season=` query param; defaults to the most recent season.
- "Public page ↗" button added to league home header (visible to all members).

**SQL function**: `public_league_standings` in `supabase/schema.sql` updated with a real
CTE implementation (gross, per-hole 1/0.5/0, most recent season; exact for
`individual_stroke`, best-effort for other formats). **Must be re-run in Supabase SQL
editor** — the local file is updated but the live database function still has the old body.

### ✅ Step 12 — Conflict Resolution Queue

Done. `next build` passed with zero TypeScript errors.

```
/dashboard/.../events/[eventId]/conflicts                               ✅ conflict resolution queue (admin only)
```

New files:
- `app/.../events/[eventId]/conflicts/actions.ts` — `resolveConflictAction(_prev, formData)`:
  admin-only; loads the conflict (validates it's open + belongs to this event); validates
  `winning_hole_score_id` is one of the two source rows; updates `score_conflicts` with
  `winning_hole_score_id`, `status='resolved'`, `resolved_by`, `resolved_at`; flips the
  losing `hole_scores` row to `is_superseded=true` and the winning row to `is_superseded=false`
  (never deletes either row — audit trail, hard rule 31); if `counts_toward_handicap=true` and
  `conflict.user_id IS NOT NULL` and a `handicap_history` row already exists for that
  user+event, re-runs `runHandicapEngine` (the `on_handicap_history_change` trigger then
  resyncs `league_handicap_index` automatically as a side effect); revalidates both the
  conflicts page and the event detail page.
- `app/.../events/[eventId]/conflicts/page.tsx` — admin-only Server Component (non-admins
  redirect to the event page); batch-loads open `score_conflicts`, all referenced `hole_scores`
  in one `.in()` query, and all affected user `display_name`s in one `.in()` query; renders
  per-conflict cards showing hole number, player name, Source A vs Source B strokes (with
  `edited_at` timestamp when the score was manually corrected), and `<ResolveForm>`.
- `app/.../events/[eventId]/conflicts/_components/resolve-form.tsx` — `'use client'`;
  `useActionState(resolveConflictAction)`; single `<form>` with two submit buttons that share
  `name="winning_hole_score_id"` but different `value`s — whichever button is clicked supplies
  the winning id; error state display; `disabled={pending}` with "Saving…" label.

Event detail page badge (already in place from earlier):
- Admin view: "Score conflicts" nav link with a red count badge (inline circle) when
  `openConflictCount > 0`; always visible so the admin knows to check even with 0.
- Member view: amber info banner when conflicts exist, directing them to contact the league admin.

---

### maybeSingle() vs single() — use maybeSingle() when the row may not exist
```typescript
// WRONG — single() throws PostgREST error if 0 rows returned (e.g. league has no seasons yet)
const { data } = await supabase.from('seasons').select('id').eq('league_id', id).limit(1).single()

// RIGHT — maybeSingle() returns null safely when there are no matching rows
const { data } = await supabase.from('seasons').select('id').eq('league_id', id).limit(1).maybeSingle()
// data is null if no rows; data.id is available if a row exists
```

### Zod v4: z.coerce.number() does not accept invalid_type_error
```typescript
// WRONG — TypeScript build error: 'invalid_type_error' does not exist in type
z.coerce.number({ invalid_type_error: 'Enter a number' })

// RIGHT — use plain range validators only
z.coerce.number().min(25).max(85)
z.coerce.number().int().min(55).max(155)
```

### Course ownership guard — requireCourseOwner pattern
```typescript
// Use service client to read created_by; compare to authenticated user.id
async function requireCourseOwner(courseId: string): Promise<string> {
  const user = await getUser()
  if (!user) throw new Error('Unauthorized')
  const service = createServiceClient()
  const { data } = await service.from('courses').select('created_by').eq('id', courseId).single()
  if (!data || data.created_by !== user.id) throw new Error('Forbidden')
  return user.id
}
// Call before every course/tee/holes mutation — RLS does NOT protect service-client writes
```

---

## Production Bug Fix — Redirect Loop (Post-v1)

**Status as of 2026-07-12:** Dashboard loads locally and in production. All 12 build steps remain complete. Two local code changes have been made but **not yet committed or pushed to Vercel** — do that first in the next session.

### Root Cause: RLS Infinite Recursion (`42P17`)

The app was stuck in an infinite `/dashboard` ↔ `/login` redirect loop. The cause was a self-referential RLS policy on `league_memberships`:

- The old `lm_select` policy queried `league_memberships` to check if the user was a member — which re-triggered `lm_select`, causing PostgreSQL to throw `42P17 infinite recursion detected in policy for relation "league_memberships"`.
- This made `getUser()` in `lib/dal.ts` return `null` (DB query failed silently).
- `requireUser()` redirected to `/login`. The middleware saw a valid session and redirected back to `/dashboard`. Loop.

**Root cause was invisible on Vercel** — errors were swallowed. Found by running `npm run dev` locally with the same Supabase credentials and reading the server console.

### SQL Fixes Applied in Production Supabase (already live)

All of the following SQL was run directly in the Supabase SQL Editor against project `djnxybyihtdfgsbtnssm`. The local `supabase/schema.sql` file has been updated to match.

```sql
-- 1. Simplified users_select — removed double-join subquery that also hit league_memberships
DROP POLICY IF EXISTS users_select ON users;
CREATE POLICY users_select ON users
  FOR SELECT USING (id = auth.uid());

-- 2. SECURITY DEFINER helper — reads league_memberships without triggering lm_select RLS
--    auth.uid() is called in the POLICY (caller context), NOT inside the function.
--    Parameterized uid breaks the recursion cycle.
CREATE OR REPLACE FUNCTION user_league_ids(uid UUID)
RETURNS SETOF UUID
SECURITY DEFINER
SET search_path = public
LANGUAGE sql
STABLE
AS $$
  SELECT league_id FROM league_memberships WHERE user_id = uid;
$$;

-- 3. Replaced self-referential lm_select with clean policy using the helper
DROP POLICY IF EXISTS lm_select ON league_memberships;
CREATE POLICY lm_select ON league_memberships
  FOR SELECT USING (
    league_id IN (SELECT user_league_ids(auth.uid()))
  );

-- 4. Explicit grants (belt-and-suspenders — were missing)
GRANT SELECT ON TABLE public.users TO authenticated;
GRANT SELECT ON TABLE public.users TO anon;
```

**Key lesson:** `auth.uid()` must be called in the POLICY EXPRESSION (caller context), not inside a `SECURITY DEFINER` function body. When running as the function owner (`postgres`), JWT session context may not propagate, making `auth.uid()` return null or fail with `42501`.

### Code Changes (local only — not yet committed/pushed to Vercel)

**`middleware.ts`** — Fixed cookie forwarding on redirect. Previously `NextResponse.redirect()` discarded refreshed session cookies stored in `supabaseResponse`. Now both redirect branches copy all cookies:

```typescript
const redirectResponse = NextResponse.redirect(url)
supabaseResponse.cookies.getAll().forEach(({ name, value, ...options }) =>
  redirectResponse.cookies.set(name, value, options)
)
return redirectResponse
```

**`lib/dal.ts`** — Added error logging to `getUser()` so failures are visible in server logs (both local and Vercel function logs):

```typescript
if (authError) console.error('[getUser] auth error:', authError.message)
// ...
if (dbError) console.error('[getUser] db error:', dbError.message, dbError.code)
```

### Next.js 16: middleware → proxy rename

`middleware.ts` currently generates a deprecation warning:
```
⚠ The "middleware" file convention is deprecated. Please use "proxy" instead.
```
Functionality is **identical** — this is purely a file rename. Rename `middleware.ts` → `proxy.ts` to silence the warning.

### Pending Actions for Next Session (in order)

1. **Commit and push** `middleware.ts` and `lib/dal.ts` changes to git, then trigger Vercel redeploy so production matches local.
2. **(Optional)** Rename `middleware.ts` → `proxy.ts` (Next.js 16 convention; non-breaking).
3. **Restore cross-league user visibility** in `users_select`. Policy was simplified to `id = auth.uid()` only — users cannot currently see other league members' profile rows in queries that join `users`. The intended rule is "own row OR any user sharing a league." Restore using the `user_league_ids()` helper:
   ```sql
   DROP POLICY IF EXISTS users_select ON users;
   CREATE POLICY users_select ON users
     FOR SELECT USING (
       id = auth.uid()
       OR id IN (
         SELECT user_id FROM league_memberships
         WHERE league_id IN (SELECT user_league_ids(auth.uid()))
       )
     );
   ```
   Verify no new recursion cycle: the inner `league_memberships` query goes through `lm_select` which calls `user_league_ids()` — the SECURITY DEFINER function bypasses RLS, so no cycle.
4. **End-to-end production test** after Vercel redeploy: login, dashboard, create league, invite member, create season + event + teams, generate pairings, enter scores, view leaderboard, standings, skins, treasury.

---

## Critical Patterns — Ongoing (apply to any future feature work)

- **All service-role writes** use `createServiceClient()` from `lib/supabase/server.ts`
- **`assertCanEnterScores(userId, eventId, pairingId)`** (three args — `lib/score-entry.ts`)
  is already implemented; call it from any future handler that writes to `hole_scores`
- **Every scoring query** must filter both `is_superseded = false` AND `is_ghost = false`
- **Leaderboard polls every 30 seconds** (not websockets — implemented in Step 6; pattern: `setInterval(() => router.refresh(), 30_000)` in a `useEffect`)
- **`public_league_standings` SQL function is stale** — `supabase/schema.sql` has a real CTE
  implementation but the live Supabase DB still has the old `0::NUMERIC, 0` placeholder body.
  Re-run the function definition in Supabase SQL editor before going to production.
  (The public standings page calls `computeSeasonStandings()` TypeScript directly and is unaffected.)
- **Admin override clear order** (hard rule 42): flip `handicap_status` away from
  `'admin_assigned'` BEFORE calling `recompute_league_handicap`, not after — ✅ implemented
  in `clearHandicapOverrideAction` (Step 7)
- **Invite emails go through Resend** (`RESEND_API_KEY` + `RESEND_FROM_EMAIL` in `.env.local`),
  never Supabase Auth emailer — already implemented in Step 3b Part A
- **`leagues.settings` JSONB** is not read by any v1 logic — do not build a settings inheritance chain
- **Supabase TS client rejects union-type insert payloads** — use two separate `.insert()` calls
  in a ternary, not a variable holding the union type (see Step 5 notes above)
- **`courseHandicap(handicapIndex, slopeRating)` lives in `lib/handicap.ts`** — import from
  there for net-score computations in Step 9; do not re-implement inline
- **`scoreForBasis` (hard rule 65) requires pre-fetched `course_holes` and
  `league_memberships`** — never issue per-row queries inside a hole loop; bulk-fetch both
  before the engine runs (pattern established in leaderboard Step 6 and points engine Step 8)
- **`computeSeasonStandings` lives in `lib/points.ts`** — the public page (Step 11) calls this
  directly; it is the single source of truth for all standings. Do NOT write a second divergent
  points calculation anywhere else.
- **`skins_results` has `UNIQUE (event_id, hole_number, basis)`** — skins engine inserts must
  use `ON CONFLICT ... DO UPDATE` (upsert), never plain insert; same for recalculation after
  a score correction (hard rules 39, 57)
- **`skins_results.carry_over_count`** is a running total built sequentially as the engine
  processes holes in order — never a backward walk. `void_hole` does NOT increment it;
  only `carry_over` does. Payout = `skins_buyin_amount × (carry_over_count + 1)` (hard rule 57)
- **Team skins payout (`skins_basis = 'team'`)** writes one `ledger_entries` row per team
  member (split = `FLOOR(total / count * 100) / 100`), never a single team-level row —
  `ledger_entries.user_id` is NOT NULL (hard rule 63)
- **`skins_basis = 'both'`** means run the engine twice (once gross, once net), producing
  two independent sets of `skins_results` rows tagged `'gross'` and `'net'` respectively —
  `'both'` never appears as a `basis` value on `skins_results` rows themselves (hard rule 39)
- **Ghost scores (`is_ghost = true`) are excluded from skins** via the `liveScoreRows` helper
  filter, which also excludes `is_superseded = true`; every scoring engine must go through
  `liveScoreRows`, not its own inline filter (hard rules 16, 55)
- **Zod v4**: use `.issues[0]?.message` on a `ZodError`, not `.errors[0]?.message`
