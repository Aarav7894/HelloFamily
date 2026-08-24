# HelloFamily — Project Status

> Living document. Update this every session. Long-term/stable project
> knowledge (product scope, architecture, schema, conventions) lives in
> [CLAUDE.md](CLAUDE.md) instead — don't duplicate it here.

**Last updated**: 2026-08-23, after building and deploying push notifications
for completed/concern check-ins (server-side fully verified; client-side
registration awaits a physical-device test — see "Exact next steps").

## Completed so far

- **Auth**: real Supabase email/password signup, login, logout, session restore (AsyncStorage-persisted, auto-refresh on foreground).
- **Role-based routing**: `app/index.tsx` gate → `/family` (adult_child) or `/check-in` (older_adult) tab groups, or `/role-select` fallback.
- **Family invite system**: create (`create_invite` RPC) → Mail/Messages hand-off with the link pre-filled → redeem (`redeem_invite` RPC) → `family_connections` row. Only a token hash is ever stored.
- **Real check-in writes**: older adult's 3-question form → `check_ins` insert → trigger creates `daily_statuses` row.
- **Adult child Family tab**: reads real connected members + today's status + last completed/concern date; per-member Call/Message buttons (`tel:`/`sms:` using `profiles.phone_number`).
- **Older adult's own check-in history and "today" confirmation copy**: now read real data (`fetchOwnCheckInHistory`, `fetchTodayCheckInStatus`) — this used to be local fake sample data (`lib/app-state.tsx`, now deleted).
- **Both tab groups rebuilt as native-feeling iOS tab experiences**: `app/(tabs)` (Family / Settings) and `app/(checkin-tabs)` (Check-In / History), each self-guarding on role.
- **Welcome screen rebuilt** to match a supplied reference: DM Serif Display headline, Inter body copy, a real family-connection illustration (`assets/images/family-connection.png`, chroma-keyed to blend into the background), bespoke Log In / Create Account buttons.
- **Daily Check-In form rebuilt**: numbered steps, a single-container segmented answer control (`components/segmented-choice.tsx`) instead of three separate boxes, fits one screen with no scrolling.
- **Invite delivery reworked**: no generic share sheet — "Send Invite via Mail"/"Send Invite via Message" open Mail/Messages directly with the link pre-filled; a failed send now deletes the just-created invite instead of leaving an orphaned row; pending invites can be deleted individually or all at once.
- **`profiles.phone_number`** column added (migration `20260813135758_add_profiles_phone_number.sql`), collected at invite redemption, used for the Family tab's Call/Message buttons.
- **The older adult's daily check-in reminder notification** — see PROJECT_STATUS history for full detail; `lib/notifications.ts`'s `syncDailyCheckInReminder`.
- **Push notifications for completed/concern check-ins, adult_child side** (this session) — see "Just completed" below.
- **Migration history fully backfilled and in sync with remote** (8 migrations, `npx supabase migration list` confirms local == remote for all).
- **Generated TypeScript types** wired into the Supabase client (`src/types/database.types.ts`, `createClient<Database>(...)`).

## Just completed this session: push notifications for completed/concern check-ins

Implements the biggest remaining MVP gap: the adult child now gets a push the
moment a connected older adult's check-in resolves to `completed` or
`concern`. "Missed" check-in alerts are still not built (needs a separate
scheduled job that doesn't exist yet — see "Unfinished work" below).

- **Migration** `supabase/migrations/20260823192737_push_tokens_and_checkin_notify.sql`:
  - `public.register_push_token(p_token, p_platform)` — SECURITY DEFINER RPC the client calls instead of a raw `push_tokens` upsert (a raw upsert can hit an RLS ownership conflict if the same physical token was previously registered to a different user — common in dev when reusing a simulator/device across test accounts).
  - `checkin_status_notify` trigger on `daily_statuses` AFTER INSERT (`WHEN status in ('completed','concern')`) → `public.notify_checkin_status()` → `net.http_post` (pg_net) to the Edge Function below. Note: this project's remote database does **not** have the `supabase_functions` convenience schema, so the trigger calls `net.http_post` directly rather than through `supabase_functions.http_request`.
  - `create extension if not exists pg_net;` — newly enabled on this project.
- **New Edge Function** `supabase/functions/notify-checkin/index.ts` (first Edge Function in this repo) — re-fetches the `daily_statuses` row by id with a service-role client (does not trust the webhook payload's contents, so a spoofed call to the function's public URL can't fabricate a notification), looks up connected adult_child(s), filters by their `notification_preferences` alert toggles, fetches their active `push_tokens`, and posts to Expo's push API in batches of 100. Marks tokens Expo reports as `DeviceNotRegistered` inactive.
- **Client**: `lib/notifications.ts` — new `registerForPushNotifications()` (permission + `getExpoPushTokenAsync({ projectId })`, wrapped in try/catch — cannot be exercised on the Simulator at all, must degrade silently). `lib/family-api.ts` — new `registerPushToken()` wrapping the RPC. `app/(tabs)/_layout.tsx` — new `useEffect` calling both for `adult_child` sessions, mirroring the existing older-adult reminder-sync effect.
- **`tsconfig.json`** — added `"exclude": ["supabase/functions/**/*"]`. This is the first Edge Function in the repo; without the exclude, `tsc` tried to type-check Deno's `jsr:` imports and globals against the RN/Node project and failed.
- **Verified so far**: `pnpm typecheck`/`pnpm lint` clean. Migration applied to the linked remote project and confirmed via direct SQL (`register_push_token` and `notify_checkin_status` functions exist, `checkin_status_notify` trigger exists on `daily_statuses`). Edge Function deployed and smoke-tested live with `curl` against three payloads (a real completed/concern row id, a nonexistent id, a wrong-table payload) — each returned the expected `{"skipped": "..."}` / send-attempt response.
- **Not yet verified**: actual client-side token registration and end-to-end push delivery — both require a physical iPhone (Expo does not support real push tokens on the iOS Simulator at all). See "Exact next steps."

## Earlier: the older adult's local daily reminder notification

- `lib/notifications.ts` (new) — `syncDailyCheckInReminder(enabled, time)`: cancels any existing scheduled reminder, and if enabled, requests notification permission and schedules a repeating daily local notification at the given time via `expo-notifications`.
- `app/(checkin-tabs)/_layout.tsx` — calls `fetchNotificationPreferences()` then `syncDailyCheckInReminder(...)` in a `useEffect`, for `older_adult` sessions only.
- `lib/family-api.ts` — added `fetchNotificationPreferences()` (reads `notification_preferences.daily_reminder_enabled`/`daily_reminder_time` for the current user).
- `app.config.js` — added `"expo-notifications"` to the `plugins` array (adds the `aps-environment` entitlement automatically via `expo prebuild`).
- `package.json`/`pnpm-lock.yaml` — added `expo-notifications` dependency.
- **Required and completed a real native rebuild** (`expo prebuild` implicitly, then `npx expo run:ios --device "68DFA0F6-FFFD-4074-A95A-CE7CB46F645B"`) — a JS-only reload is not enough for a new native module.
- **Verified working** via a native device log stream (not just "no crash"): `xcrun simctl spawn <udid> log stream ... 'subsystem contains "UserNotifications"'` showed `Adding notification request ...` → `Added notification request: [ hasError: 0 ]`.

### Resolved: `ExpoPushTokenManager` native-module error

Importing the `expo-notifications` package root (`import * as Notifications from "expo-notifications"`) crashes at import time with:

```
Error: Cannot find native module 'ExpoPushTokenManager'
```

The error occurred with the older Expo SDK 57.0.11 native dependency set. The
SDK patch upgrade in PR #1 moved `expo-notifications` to 57.0.13. After
regenerating the native dependency graph, the standard package-root import
loaded successfully in an iOS 26 Simulator dev build. `lib/notifications.ts`
now uses the public `expo-notifications` API instead of unsupported deep
imports into the package's build output.

The generated `ios/` and `android/` folders are ignored. Run `pnpm prebuild`
after checking out the dependency upgrade so the native projects match the
JavaScript packages before running the app.

**A Metro cache gotcha found along the way**: after editing `lib/notifications.ts`, the exact same stale error (referencing the *old*, already-deleted import line) kept reappearing on fresh app launches. This was a stale Metro transform cache, not a real repro — killing the Metro process (port 8081) and restarting with `pnpm start --clear` fixed it. **If you're debugging something in this file and the error message doesn't match the current file content, clear the Metro cache before concluding anything.**

## Unresolved bugs / issues

1. **`docs/database-schema.md` is stale** — generated 2026-08-12, predates `profiles.phone_number` and the `notification_preferences` table going live. CLAUDE.md's "Database" section is current; this doc file itself has not been regenerated.
2. **No automated tests exist** in this repo (no test runner configured) — all verification this session was manual (TypeScript, Biome, and hands-on Simulator testing).

## Unfinished work

In priority order (also see CLAUDE.md's "Confirmed MVP scope" — this list is what's left of it):

1. **Verify push notifications on a real device** (built this session, server-side verified, client-side/end-to-end not yet) — sign in as `adult_child` on a physical iPhone, confirm a `push_tokens` row appears, then submit real `completed` and `concern` check-ins as the connected `older_adult` and confirm both arrive. See "Exact next steps."
2. **Missed check-in alerts** — still needs a separate scheduled process (Supabase Cron / Edge Function on a schedule) to create `missed` `daily_statuses` rows after the cutoff time in the first place; no client code path should ever create a `missed` row itself. The `notification_preferences.missed_alert_enabled` column and the push-delivery Edge Function's plumbing are ready for this, but nothing writes a `missed` status yet.
3. **Re-enable email confirmation** in the Supabase dashboard before shipping (see "Temporary testing settings" below).
4. **Tighten client-side email validation** back to a real pattern in `app/sign-up.tsx` and `app/invite/[token].tsx` (currently loosened for testing with placeholder addresses).
5. **Invite management**: no revoke-invite UI beyond delete, no resend/regenerate for an expired invite, no expiry countdown shown to the user.
6. **Universal links**: current deep link is a custom scheme (`hello-family://invite/<token>`), which only works if the app is already installed. A public launch needs `https://hellofamilyapp.com/invite/...` + Associated Domains + a hosted `apple-app-site-association`.
7. **Finish `docs/supabase-project-settings.md`** with the remaining dashboard-only values (site URL, JWT expiry, enabled auth providers).
8. **Settings UI for alert preferences**: `notification_preferences.completed_alert_enabled`/`concern_alert_enabled` have no toggle UI (Settings tab is still just Log Out) — deliberately deferred when push notifications were built, defaults are both `true`.
9. Regenerate `docs/database-schema.md` from the live schema (see Unresolved Issues #2) — low priority, informational only.

## Files recently changed (this session)

- `supabase/migrations/20260823192737_push_tokens_and_checkin_notify.sql` — **new**. `register_push_token` RPC + `checkin_status_notify` trigger/function + `pg_net` extension. Applied to the linked remote project.
- `supabase/functions/notify-checkin/index.ts` — **new**. First Edge Function in this repo. Deployed to the remote project.
- `src/types/database.types.ts` — regenerated from the updated schema.
- `lib/notifications.ts` — added `registerForPushNotifications()`.
- `lib/family-api.ts` — added `registerPushToken()`.
- `app/(tabs)/_layout.tsx` — new `useEffect` registering push for `adult_child` sessions.
- `tsconfig.json` — added `"exclude": ["supabase/functions/**/*"]` (Deno code can't be type-checked by the RN/Node `tsc` config).
- `CLAUDE.md` — documented the new RPC, trigger, and push-notification architecture.
- `PROJECT_STATUS.md` — this update.

Not yet committed — see the user before committing/pushing (per this project's git rules).

## Temporary testing settings — must revisit before shipping

- **Email confirmation is disabled** in the Supabase dashboard (Authentication → Sign In / Providers → Email → "Confirm email" toggled off), at the project owner's explicit request, so sign-up works with placeholder/fake addresses during testing. The app code already handles both outcomes (`signUp()` returning a session immediately vs. showing `/confirm-email`), so re-enabling needs no code change — just flip the dashboard toggle.
- **Client-side email validation is deliberately loose**: `EMAIL_PATTERN = /^[^\s@]+@[^\s@]+$/` in `app/sign-up.tsx` and `app/invite/[token].tsx` (just requires an `@`). `app/login.tsx` still has the stricter original pattern. Marked with a `// Loosened for pre-launch testing` comment in the code.
- Test accounts named "Dad"/"Mom" (older_adult, connected to an adult_child test account) exist in the linked Supabase project from earlier manual testing, including a manually-backfilled `phone_number` on at least one of them. These are throwaway dev-project rows, not anything to preserve or treat as real data.
- **GitHub remote now configured** (2026-08-18): private repo at `git@github.com:Aarav7894/HelloFamily.git`, `origin/main` pushed and tracked. Auth is via a new ed25519 SSH key (`~/.ssh/id_ed25519`) added to the user's GitHub account — `gh` CLI is not installed on this machine.

## Important warnings / things that must not be changed without discussion

- **Keep the Expo SDK package patch versions aligned** and regenerate the native projects after changing them.
- **Do not modify the database schema, RLS policies, triggers, or functions** without explaining the change and getting explicit approval first — this is the project owner's own standing rule (see CLAUDE.md).
- **Do not let the service-role key or DB password enter the mobile app or its repo.**
- **Do not weaken the `check_ins`/`daily_statuses` privacy split** (adult_child must never read raw check-in answers).
- **Do not hand-edit anything under `ios/` or `android/`** — both are gitignored and fully regenerated by `expo prebuild`/`expo run:ios` from `app.config.js`. Any native-facing change (plugins, entitlements) belongs in `app.config.js`.
- **Do not run `supabase db pull`/`db dump`/`db diff`** — Docker isn't installed on this machine and these commands require it. Use `supabase db query --linked` for schema introspection instead.
- **Do not push to `origin` or open a PR** without confirming with the user first — the remote exists (`git@github.com:Aarav7894/HelloFamily.git`) but an existing remote isn't standing authorization for every push.

## Exact next steps (priority order)

1. **Verify push notifications end-to-end on a physical iPhone** (server-side is already deployed and smoke-tested): sign in as an `adult_child` test account on the device, confirm `registerForPushNotifications()` yields a token and a row appears in `push_tokens` for that user, then submit a real check-in as the connected `older_adult` (Simulator is fine for that half) that resolves to `completed`, then one that resolves to `concern`, and confirm the push arrives on the device both times with the right title/body.
2. Build the "missed check-in" scheduled job (see "Unfinished work" #2) as a follow-up — the alert-delivery plumbing is ready, but nothing creates `missed` `daily_statuses` rows yet.
3. Otherwise, work down the "Unfinished work" list above in order (re-enable email confirmation prep, tighten email validation, invite management UI, universal links, Settings alert toggles, finish `docs/supabase-project-settings.md`).
