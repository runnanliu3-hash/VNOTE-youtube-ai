export const FREE_SUMMARY_LIMIT = Number(process.env.FREE_SUMMARY_LIMIT || 20);
export const FREE_ASK_LIMIT = Number(process.env.FREE_ASK_LIMIT || 30);
export const PRO_SUMMARY_LIMIT = Number(process.env.PRO_SUMMARY_LIMIT || 200);
export const PRO_ASK_LIMIT = Number(process.env.PRO_ASK_LIMIT || 300);

export const SUPABASE_URL = normalizeSupabaseUrl(process.env.SUPABASE_URL);
export const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
export const SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
export const VNOTE_API_BASE_URL = normalizeUrl(process.env.VNOTE_API_BASE_URL);
export const PADDLE_API_KEY = process.env.PADDLE_API_KEY || "";
export const PADDLE_WEBHOOK_SECRET = process.env.PADDLE_WEBHOOK_SECRET || "";
export const PADDLE_PRICE_ID = process.env.PADDLE_PRICE_ID || "";
export const PADDLE_CLIENT_TOKEN = process.env.PADDLE_CLIENT_TOKEN || "";
export const PADDLE_ENVIRONMENT = "sandbox";

export const PLANS = {
  free: {
    priceMonthly: 0,
    monthly_summary_limit: FREE_SUMMARY_LIMIT,
    monthly_ask_limit: FREE_ASK_LIMIT
  },
  pro: {
    priceMonthly: 4.99,
    monthly_summary_limit: PRO_SUMMARY_LIMIT,
    monthly_ask_limit: PRO_ASK_LIMIT
  }
};

export const DEFAULT_PROFILE = {
  plan: "free",
  monthly_summary_limit: PLANS.free.monthly_summary_limit,
  monthly_ask_limit: PLANS.free.monthly_ask_limit,
  summary_used: 0,
  ask_used: 0,
  subscription_status: "inactive",
  subscription_provider: null,
  subscription_customer_id: null,
  subscription_id: null
};

export function planLimits(plan) {
  return PLANS[String(plan || "").toLowerCase()] || PLANS.free;
}

function normalizeSupabaseUrl(value) {
  return String(value || "")
    .trim()
    .replace(/\/rest\/v1\/?$/i, "")
    .replace(/\/+$/, "");
}

function normalizeUrl(value) {
  return String(value || "")
    .trim()
    .replace(/\/+$/, "");
}
