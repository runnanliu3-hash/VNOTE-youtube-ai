import { PLANS } from "./config.js";
import { getSupabaseAdmin } from "./db.js";

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing"]);

export function subscriptionSnapshot(profile) {
  return {
    plan: profile.plan || "free",
    status: profile.subscription_status || "inactive",
    provider: profile.subscription_provider || null,
    customerId: profile.subscription_customer_id || null,
    subscriptionId: profile.subscription_id || null
  };
}

export function hasVnotePlus(profile) {
  return (
    String(profile.subscription_provider || "") === "paddle" &&
    ACTIVE_SUBSCRIPTION_STATUSES.has(String(profile.subscription_status || "")) &&
    String(profile.plan || "") === "pro"
  );
}

export async function updatePaddleEntitlement({ userId, customerId, subscriptionId, subscriptionStatus }) {
  if (!userId) {
    console.log("Paddle entitlement skipped: missing user_id in custom_data.");
    return null;
  }

  const status = normalizeSubscriptionStatus(subscriptionStatus);
  const isActive = ACTIVE_SUBSCRIPTION_STATUSES.has(status);
  const plan = isActive ? "pro" : "free";
  const limits = isActive ? PLANS.pro : PLANS.free;

  const { data, error } = await getSupabaseAdmin()
    .from("profiles")
    .update({
      plan,
      monthly_summary_limit: limits.monthly_summary_limit,
      monthly_ask_limit: limits.monthly_ask_limit,
      subscription_status: status,
      subscription_provider: "paddle",
      subscription_customer_id: customerId || null,
      subscription_id: subscriptionId || null,
      updated_at: new Date().toISOString()
    })
    .eq("id", userId)
    .select("*")
    .single();

  if (error) {
    console.log("Paddle entitlement update failed:", error.message);
    return null;
  }

  return data;
}

export async function recordPaddleTransaction({ userId, customerId, subscriptionId, status }) {
  if (!userId) return null;

  const { data, error } = await getSupabaseAdmin()
    .from("profiles")
    .update({
      subscription_status: normalizeSubscriptionStatus(status),
      subscription_provider: "paddle",
      subscription_customer_id: customerId || null,
      subscription_id: subscriptionId || null,
      updated_at: new Date().toISOString()
    })
    .eq("id", userId)
    .select("*")
    .single();

  if (error) {
    console.log("Paddle transaction profile update failed:", error.message);
    return null;
  }

  return data;
}

function normalizeSubscriptionStatus(value) {
  const status = String(value || "").toLowerCase();
  if (status === "canceled" || status === "cancelled") return "canceled";
  return status || "inactive";
}
