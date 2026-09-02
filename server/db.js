import { createClient } from "@supabase/supabase-js";
import { SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from "./config.js";

let adminClient = null;

export function isDatabaseConfigured() {
  return Boolean(SUPABASE_URL && isLikelyServiceRoleKey(SUPABASE_SERVICE_ROLE_KEY));
}

export function getSupabaseAdmin() {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Supabase is not configured.");
  }

  if (!isLikelyServiceRoleKey(SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error("Supabase service role key is not configured.");
  }

  if (!adminClient) {
    adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      global: {
        fetch: createAdminFetch(SUPABASE_SERVICE_ROLE_KEY),
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY
        }
      },
      auth: {
        autoRefreshToken: false,
        persistSession: false
      }
    });
  }

  return adminClient;
}

export async function supabaseAdminRest(path, options = {}) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Supabase is not configured.");
  }

  if (!isLikelyServiceRoleKey(SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error("Supabase service role key is not configured.");
  }

  const apiKey = String(SUPABASE_SERVICE_ROLE_KEY || "").trim();
  const headers = new Headers(options.headers || {});
  headers.set("apikey", apiKey);
  headers.set("Content-Type", headers.get("Content-Type") || "application/json");

  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path.replace(/^\/+/, "")}`, {
    ...options,
    headers
  });

  const text = await response.text();
  const data = text ? safeJsonParse(text) : null;

  if (!response.ok) {
    const error = new Error(data?.message || data?.error || `Supabase REST request failed with ${response.status}`);
    error.status = response.status;
    error.code = data?.code || null;
    error.details = data?.details || null;
    throw error;
  }

  return data;
}

function isLikelyServiceRoleKey(value) {
  const key = String(value || "").trim();
  if (!key || key.startsWith("sb_publishable_")) return false;
  if (key.startsWith("sb_secret_")) return true;

  const claims = decodeJwtPayload(key);
  if (!claims) return true;
  return claims.role === "service_role";
}

function createAdminFetch(apiKey) {
  const normalizedApiKey = String(apiKey || "").trim();
  const secretBearer = `Bearer ${normalizedApiKey}`;

  return (input, init = {}) => {
    const headers = new Headers(init.headers || {});
    const authorization = headers.get("authorization")?.trim();

    headers.set("apikey", normalizedApiKey);

    if (authorization === secretBearer && normalizedApiKey.startsWith("sb_secret_")) {
      headers.delete("authorization");
    }

    return fetch(input, {
      ...init,
      headers
    });
  };
}

function decodeJwtPayload(value) {
  const parts = String(value || "").split(".");
  if (parts.length < 2) return null;

  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
