import { DEFAULT_PROFILE } from "./config.js";
import { getSupabaseAdmin, isDatabaseConfigured } from "./db.js";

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
    const dbError = new Error("Unable to load user profile.");
    dbError.statusCode = 500;
    throw dbError;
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

  const { data, error } = await supabase
    .from("profiles")
    .insert(profile)
    .select("*")
    .single();

  if (error) {
    const dbError = new Error("Unable to load user profile.");
    dbError.statusCode = 500;
    throw dbError;
  }

  return data;
}

function getBearerToken(value) {
  const match = String(value || "").match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || "";
}
