const DEFAULT_API_BASE_URL = "https://vnote-api-clean.onrender.com";
let publicConfig = {
  apiBaseUrl: DEFAULT_API_BASE_URL,
  ...(window.VNOTE_PUBLIC_CONFIG || {})
};
let authClient = null;
const authInitPromise = initializeAuthClient();

function authReady() {
  return Boolean(authClient);
}

async function ensureReady() {
  await authInitPromise;
  return authReady();
}

async function initializeAuthClient() {
  publicConfig = await loadPublicConfig();
  const supabasePublishableKey = publicConfig.supabasePublishableKey || publicConfig.supabaseAnonKey || "";

  if (!window.supabase || !publicConfig.supabaseUrl || !supabasePublishableKey) {
    return null;
  }

  authClient = window.supabase.createClient(publicConfig.supabaseUrl, supabasePublishableKey);
  return authClient;
}

async function loadPublicConfig() {
  const current = {
    apiBaseUrl: DEFAULT_API_BASE_URL,
    ...(window.VNOTE_PUBLIC_CONFIG || {}),
    ...publicConfig
  };
  const hasSupabaseConfig = current.supabaseUrl && (current.supabasePublishableKey || current.supabaseAnonKey);

  if (hasSupabaseConfig) return current;

  try {
    const response = await fetch(`${current.apiBaseUrl}/api/public-config`);
    const remoteConfig = await response.json().catch(() => ({}));
    if (!response.ok) return current;

    return {
      ...current,
      ...remoteConfig,
      apiBaseUrl: remoteConfig.apiBaseUrl || current.apiBaseUrl
    };
  } catch {
    return current;
  }
}

async function getSession() {
  await ensureReady();
  if (!authClient) return null;
  const { data } = await authClient.auth.getSession();
  return data?.session || null;
}

async function getAccessToken() {
  const session = await getSession();
  return session?.access_token || "";
}

async function signOut() {
  await ensureReady();
  if (!authClient) return;
  await authClient.auth.signOut();
  window.location.href = "/";
}

async function fetchAccountProfile() {
  const token = await getAccessToken();
  if (!token) throw new Error("Authentication required");

  const response = await fetch(`${publicConfig.apiBaseUrl}/me`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Unable to load account.");
  return data;
}

async function fetchPaddleConfig() {
  const token = await getAccessToken();
  if (!token) throw new Error("Authentication required");

  const response = await fetch(`${publicConfig.apiBaseUrl}/api/paddle/config`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Unable to start checkout.");
  return data;
}

async function openPaddleCheckout(button) {
  if (!(await ensureReady())) {
    throw new Error("Supabase public config is missing.");
  }

  const session = await getSession();
  if (!session) {
    window.location.href = "/login/";
    return;
  }

  if (!window.Paddle) {
    throw new Error("Paddle.js failed to load.");
  }

  const config = await fetchPaddleConfig();
  window.Paddle.Environment.set("sandbox");
  window.Paddle.Initialize({
    token: config.clientToken
  });
  window.Paddle.Checkout.open({
    items: [{ priceId: config.priceId, quantity: 1 }],
    customer: config.customer,
    customData: config.customData,
    settings: {
      displayMode: "overlay",
      theme: "light",
      successUrl: `${window.location.origin}/account/?checkout=success`
    }
  });

  if (button) button.textContent = "Checkout opened";
}

function attachPaddleUpgradeButtons() {
  document.querySelectorAll("[data-paddle-upgrade]").forEach((button) => {
    if (button.dataset.paddleBound === "true") return;
    button.dataset.paddleBound = "true";
    button.addEventListener("click", async () => {
      const original = button.textContent;
      button.disabled = true;
      button.textContent = "Opening checkout...";

      try {
        await openPaddleCheckout(button);
      } catch (error) {
        button.textContent = error.message || "Coming soon.";
        setTimeout(() => {
          button.textContent = original;
          button.disabled = false;
        }, 1800);
        return;
      }

      setTimeout(() => {
        button.textContent = original;
        button.disabled = false;
      }, 1800);
    });
  });
}

function findSessionForExtension() {
  for (let index = 0; index < window.localStorage.length; index += 1) {
    const key = window.localStorage.key(index);
    if (!key || !key.startsWith("sb-") || !key.endsWith("-auth-token")) continue;

    try {
      const value = JSON.parse(window.localStorage.getItem(key) || "{}");
      if (value?.access_token && value?.user) return value;
    } catch {
      // Ignore unrelated localStorage values.
    }
  }

  return null;
}

async function notifyExtensionSession() {
  const session = await getSession();
  const payload = session || findSessionForExtension();
  if (!payload?.access_token) return;

  window.postMessage(
    {
      source: "VNOTE_WEBSITE",
      type: "VNOTE_AUTH_SESSION",
      session: payload
    },
    window.location.origin
  );
}

window.VNOTE_AUTH = {
  get client() {
    return authClient;
  },
  ready: authReady,
  ensureReady,
  getSession,
  getAccessToken,
  signOut,
  fetchAccountProfile,
  fetchPaddleConfig,
  openPaddleCheckout,
  attachPaddleUpgradeButtons,
  notifyExtensionSession
};

authInitPromise.then(() => attachPaddleUpgradeButtons());
