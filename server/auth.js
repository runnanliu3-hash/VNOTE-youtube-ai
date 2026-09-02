import { DEFAULT_PROFILE } from "./config.js";
import { getSupabaseAdmin, isDatabaseConfigured, supabaseAdminRest } from "./db.js";

export function requireAuthConfigured() {
  if (!isDatabaseConfigured()) {
    const error = new Error("Authentication is not configured.");
    error.statusCode = 503;
    throw error;
  }
}

export async function authenticateRequest(req, _res, next) {
  try {
    requireAuthConfigured();

    const token = getBearerToken(req.headers.authorization);
    if (!token) {
      const error = new Error("Authentication required");
      error.statusCode = 401;
      throw error;
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase.auth.getUser(token);

    if (error || !data?.user) {
      logSupabaseError("auth.getUser", error);
      const authError = new Error("Authentication required");
      authError.statusCode = 401;
      throw authError;
    }

    req.user = data.user;
    req.profile = await ensureProfile(data.user);
    return next();
  } catch (error) {
    return next(error);
  }
}

export async function ensureProfile(user) {
  const supabase = getSupabaseAdmin();
  const email = user.email || "";
  const metadata = user.user_metadata || {};
  const fallbackName = email ? email.split("@")[0] : "VNOTE user";

  const { data: existing, error: loadError } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (loadError) {
    logSupabaseError("profiles.select", loadError);
    const fallbackProfile = await loadProfileViaRest(user.id);
    if (fallbackProfile) return fallbackProfile;
  }

  if (existing) return existing;

  const profile = {
    id: user.id,
    email,
    name: metadata.full_name || metadata.name || fallbackName,
    avatar_url: metadata.avatar_url || metadata.picture || null,
    billing_cycle_start: new Date().toISOString(),
    ...DEFAULT_PROFILE
  };

  return createProfileViaRest(profile);
}

function getBearerToken(value) {
  const match = String(value || "").match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || "";
}

function logSupabaseError(stage, error) {
  if (!error) return;

  console.log("Supabase auth/profile error:", {
    stage,
    status: error.status || null,
    code: error.code || null,
    message: safeErrorMessage(error.message)
  });
}

function safeErrorMessage(value) {
  return String(value || "unknown").replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer [redacted]").slice(0, 240);
}

async function loadProfileViaRest(userId) {
  try {
    const rows = await supabaseAdminRest(`profiles?select=*&id=eq.${encodeURIComponent(userId)}&limit=1`, {
      method: "GET"
    });
    return Array.isArray(rows) && rows.length ? rows[0] : null;
  } catch (error) {
    logSupabaseError("profiles.rest_select", error);
    return null;
  }
}

async function createProfileViaRest(profile) {
  try {
    const rows = await supabaseAdminRest("profiles?select=*", {
      method: "POST",
      headers: {
        Prefer: "return=representation"
      },
      body: JSON.stringify(profile)
    });
    if (Array.isArray(rows) && rows.length) return rows[0];
    if (rows && !Array.isArray(rows)) return rows;
  } catch (error) {
    logSupabaseError("profiles.rest_insert", error);

    if (String(error.code || "") === "23505") {
      const existing = await loadProfileViaRest(profile.id);
      if (existing) return existing;
    }
  }

  const dbError = new Error("Unable to load user profile.");
  dbError.statusCode = 500;
  throw dbError;
}
