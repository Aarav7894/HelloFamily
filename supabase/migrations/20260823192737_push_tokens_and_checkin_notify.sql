-- Adds push-token registration and completed/concern check-in push
-- notifications for connected adult_child users.
--
-- Two independent pieces:
--
-- 1. public.register_push_token(p_token, p_platform) -- SECURITY DEFINER RPC
--    the client calls instead of a raw `push_tokens` upsert. Needed because
--    `expo_push_token` is UNIQUE and the same physical token can already be
--    attached to a *different* user_id (reused simulator/device across test
--    accounts, or a different family member signing into a shared device).
--    A client-side `.upsert(..., { onConflict: 'expo_push_token' })` would
--    fail existing RLS's `USING (auth.uid() = user_id)` check on the
--    resulting UPDATE when the existing row belongs to someone else.
--    `auth.uid()` is server-derived from the caller's JWT, never
--    client-supplied, so reassigning `user_id = auth.uid()` inside a
--    SECURITY DEFINER function carries no privilege-escalation risk -- same
--    trust model as create_invite/redeem_invite
--    (20260812050147_create_invite_functions.sql).
--
-- 2. checkin_status_notify trigger on public.daily_statuses AFTER INSERT,
--    filtered to status in ('completed', 'concern') via a WHEN clause
--    ('missed' rows -- a separate, not-yet-built feature -- are a
--    deliberate no-op here). Calls the notify-checkin Edge Function via
--    pg_net.http_post directly (this project's remote database does not
--    have the `supabase_functions` convenience schema, so we call pg_net
--    ourselves rather than through that wrapper).
--
--    The static Authorization header below carries the project's anon /
--    publishable key ONLY to satisfy the Edge Function gateway's
--    verify_jwt check. That key is already public (shipped inside the
--    mobile app bundle as EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY), so baking
--    it into this migration is not a secret leak -- it is deliberately not
--    treated as a real secret. verify_jwt is left at its default (true)
--    for the notify-checkin function; it is NOT disabled. The Edge
--    Function itself does not trust the webhook payload's `record` for
--    anything except the row id -- it re-fetches the row with the
--    service-role key before doing anything, so a spoofed POST to the
--    function's public URL (trivial, since the "secret" here is just the
--    public anon key) can at worst replay a push for a row that genuinely
--    already exists and is already completed/concern -- it cannot
--    fabricate an arbitrary notification. This residual risk (UUID-
--    guessing replay of a real, already-true event) is accepted for this
--    MVP; a future hardening step could add a Vault-backed shared-secret
--    header, deliberately skipped here to avoid embedding secrets in a
--    git-committed migration.

create extension if not exists pg_net;

-- ============================================================
-- register_push_token RPC
-- ============================================================

create or replace function public.register_push_token(p_token text, p_platform text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if p_token is null or length(trim(both from p_token)) = 0 then
    raise exception 'p_token is required';
  end if;

  if p_platform not in ('ios', 'android') then
    raise exception 'p_platform must be ios or android';
  end if;

  insert into public.push_tokens (user_id, expo_push_token, platform, active)
  values (v_uid, p_token, p_platform, true)
  on conflict (expo_push_token)
  do update set
    user_id = excluded.user_id,
    platform = excluded.platform,
    active = true,
    updated_at = now();
end;
$$;

revoke all on function public.register_push_token(text, text) from public;
grant execute on function public.register_push_token(text, text) to authenticated;

-- ============================================================
-- daily_statuses -> notify-checkin Edge Function webhook trigger
-- ============================================================

create or replace function public.notify_checkin_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform net.http_post(
    url := 'https://curtqahakfbfucrnsler.supabase.co/functions/v1/notify-checkin',
    body := jsonb_build_object(
      'type', 'INSERT',
      'table', 'daily_statuses',
      'schema', 'public',
      'record', to_jsonb(new),
      'old_record', null
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer sb_publishable_9M_dlCva6N3b9xeO54rBNA_mtO7mMQa'
    ),
    timeout_milliseconds := 5000
  );
  return new;
end;
$$;

create trigger checkin_status_notify
  after insert on public.daily_statuses
  for each row
  when (new.status in ('completed', 'concern'))
  execute function public.notify_checkin_status();
