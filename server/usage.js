import { planLimits } from "./config.js";
import { getSupabaseAdmin } from "./db.js";

export async function refreshBillingCycle(profile) {
  const start = new Date(profile.billing_cycle_start || profile.created_at || Date.now());
  const resetAt = new Date(start);
  resetAt.setMonth(resetAt.getMonth() + 1);

  if (Date.now() < resetAt.getTime()) return profile;

  const updates = {
    summary_used: 0,
    ask_used: 0,
    billing_cycle_start: new Date().toISOString(),
    updated_at: new Date().toISOString()
  };

  const { data, error } = await getSupabaseAdmin()
    .from("profiles")
    .update(updates)
    .eq("id", profile.id)
    .select("*")
    .single();

  if (error) throwUsageDbError();
  return data;
}

export function assertUsageAvailable(profile, kind) {
  const used = Number(profile[`${kind}_used`] || 0);
  const fallbackLimits = planLimits(profile.plan);
  const limit = Number(profile[`monthly_${kind}_limit`] || 0) || Number(fallbackLimits[`monthly_${kind}_limit`]);

  if (used >= limit) {
    const error = new Error(kind === "summary" ? "SUMMARY_LIMIT_REACHED" : "ASK_LIMIT_REACHED");
    error.statusCode = 402;
    error.code = error.message;
    throw error;
  }
}

export async function incrementUsage(profileId, kind) {
  const column = `${kind}_used`;
  const { data: profile, error: loadError } = await getSupabaseAdmin()
    .from("profiles")
    .select(`${column}`)
    .eq("id", profileId)
    .single();

  if (loadError) throwUsageDbError();

  const current = Number(profile?.[column] || 0);
  const { data, error } = await getSupabaseAdmin()
    .from("profiles")
    .update({
      [column]: current + 1,
      updated_at: new Date().toISOString()
    })
    .eq("id", profileId)
    .select("*")
    .single();

  if (error) throwUsageDbError();
  return data;
}

export function publicProfile(profile) {
  const fallbackLimits = planLimits(profile.plan);

  return {
    id: profile.id,
    email: profile.email,
    name: profile.name,
    avatar_url: profile.avatar_url,
    plan: profile.plan,
    monthly_summary_limit: Number(profile.monthly_summary_limit || 0) || fallbackLimits.monthly_summary_limit,
    monthly_ask_limit: Number(profile.monthly_ask_limit || 0) || fallbackLimits.monthly_ask_limit,
    summary_used: profile.summary_used,
    ask_used: profile.ask_used,
    billing_cycle_start: profile.billing_cycle_start,
    subscription_status: profile.subscription_status,
    subscription_provider: profile.subscription_provider
  };
}

function throwUsageDbError() {
  const error = new Error("Unable to update usage.");
  error.statusCode = 500;
  throw error;
}
