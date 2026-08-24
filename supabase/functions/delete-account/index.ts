// Deletes the calling user's own account. Every foreign key from
// public.profiles cascades (see 20260806000000_baseline_schema.sql), so
// deleting the auth.users row alone cleans up profiles, family_connections,
// invites, check_ins, daily_statuses, notification_preferences, and
// push_tokens automatically.
//
// Never trusts a client-supplied user id: the caller's identity is derived
// from their own JWT (via a client scoped to the incoming Authorization
// header), and only that verified id is ever passed to the service-role
// admin client.

import { createClient } from "jsr:@supabase/supabase-js@2";

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) {
    return new Response("Missing Authorization header", { status: 401 });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    console.error(
      "Missing SUPABASE_URL/SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY",
    );
    return new Response("Server misconfigured", { status: 500 });
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userError } =
    await callerClient.auth.getUser();
  if (userError || !userData.user) {
    return new Response("Invalid session", { status: 401 });
  }

  const admin = createClient(supabaseUrl, serviceRoleKey);
  const { error: deleteError } = await admin.auth.admin.deleteUser(
    userData.user.id,
  );
  if (deleteError) {
    console.error("Failed to delete user", deleteError);
    return new Response("Failed to delete account", { status: 500 });
  }

  return Response.json({ deleted: true });
});
