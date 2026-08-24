// Database Webhook target for the `checkin_status_notify` trigger on
// public.daily_statuses (see
// supabase/migrations/20260823192737_push_tokens_and_checkin_notify.sql).
//
// Does NOT trust the webhook payload's `record` contents beyond `id` -- the
// row is re-fetched with the service-role client so a spoofed POST to this
// function's public URL can't fabricate an arbitrary notification, only
// (at most) replay a push for a real, already-true existing row.

import { createClient } from "jsr:@supabase/supabase-js@2";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_BATCH_SIZE = 100;

interface WebhookPayload {
  type: "INSERT" | "UPDATE" | "DELETE";
  table: string;
  schema: string;
  record: { id?: string } | null;
  old_record: unknown;
}

interface ExpoTicket {
  status: "ok" | "error";
  id?: string;
  message?: string;
  details?: { error?: string };
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function messageFor(status: "completed" | "concern", fullName: string) {
  const name = fullName || "Your family member";
  if (status === "concern") {
    return {
      title: `${name} may need support`,
      body: "Today's check-in flagged something worth a look — nothing urgent, but check in when you can.",
    };
  }
  return {
    title: `${name} checked in`,
    body: "Everything's okay today.",
  };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  let payload: WebhookPayload;
  try {
    payload = await req.json();
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  if (payload.table !== "daily_statuses" || !payload.record?.id) {
    return Response.json({ skipped: "not a daily_statuses insert" });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    console.error("Missing SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY");
    return new Response("Server misconfigured", { status: 500 });
  }
  const admin = createClient(supabaseUrl, serviceRoleKey);

  // Re-fetch the row rather than trusting the webhook payload's contents,
  // and re-validate status here too (defense in depth against a direct,
  // spoofed POST that references a real but non-completed/concern row id).
  const { data: statusRow, error: statusError } = await admin
    .from("daily_statuses")
    .select("id, older_adult_id, status, status_date")
    .eq("id", payload.record.id)
    .maybeSingle();

  if (statusError) {
    console.error("Failed to re-fetch daily_statuses row", statusError);
    return new Response("Lookup failed", { status: 500 });
  }
  if (
    !statusRow ||
    (statusRow.status !== "completed" && statusRow.status !== "concern")
  ) {
    return Response.json({ skipped: "not a completed/concern status" });
  }

  const [{ data: profile }, { data: connections }] = await Promise.all([
    admin
      .from("profiles")
      .select("full_name")
      .eq("id", statusRow.older_adult_id)
      .maybeSingle(),
    admin
      .from("family_connections")
      .select("adult_child_id")
      .eq("older_adult_id", statusRow.older_adult_id)
      .eq("status", "active"),
  ]);

  const adultChildIds = (connections ?? []).map(
    (c) => c.adult_child_id as string,
  );
  if (adultChildIds.length === 0) {
    return Response.json({ skipped: "no connected adult children" });
  }

  const { data: prefs } = await admin
    .from("notification_preferences")
    .select("user_id, completed_alert_enabled, concern_alert_enabled")
    .in("user_id", adultChildIds);

  const prefsByUser = new Map(
    (prefs ?? []).map((p) => [p.user_id as string, p]),
  );
  const eligibleIds = adultChildIds.filter((id) => {
    const pref = prefsByUser.get(id);
    if (!pref) return true; // fail-open: DB default for both flags is true
    return statusRow.status === "concern"
      ? pref.concern_alert_enabled
      : pref.completed_alert_enabled;
  });

  if (eligibleIds.length === 0) {
    return Response.json({ skipped: "all recipients have alerts disabled" });
  }

  const { data: tokenRows } = await admin
    .from("push_tokens")
    .select("expo_push_token")
    .in("user_id", eligibleIds)
    .eq("active", true);

  const tokens = (tokenRows ?? []).map((t) => t.expo_push_token as string);
  if (tokens.length === 0) {
    return Response.json({ skipped: "no active push tokens" });
  }

  const { title, body } = messageFor(
    statusRow.status as "completed" | "concern",
    (profile?.full_name as string | null) ?? "",
  );
  const messages = tokens.map((to) => ({
    to,
    title,
    body,
    sound: "default",
    data: {
      type: "checkin_status",
      olderAdultId: statusRow.older_adult_id,
      status: statusRow.status,
      statusDate: statusRow.status_date,
    },
  }));

  const deadTokens: string[] = [];

  for (const batch of chunk(messages, EXPO_BATCH_SIZE)) {
    const res = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(batch),
    });

    if (!res.ok) {
      console.error("Expo push API error", res.status, await res.text());
      continue;
    }

    const json = await res.json();
    const tickets: ExpoTicket[] = json.data ?? [];
    tickets.forEach((ticket, i) => {
      if (
        ticket.status === "error" &&
        ticket.details?.error === "DeviceNotRegistered"
      ) {
        deadTokens.push(batch[i].to as string);
      }
    });
  }

  if (deadTokens.length > 0) {
    const { error: deactivateError } = await admin
      .from("push_tokens")
      .update({ active: false })
      .in("expo_push_token", deadTokens);
    if (deactivateError) {
      console.error("Failed to deactivate dead tokens", deactivateError);
    }
  }

  return Response.json({
    sent: messages.length,
    deactivated: deadTokens.length,
  });
});
