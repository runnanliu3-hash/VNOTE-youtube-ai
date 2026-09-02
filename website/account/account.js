const auth = window.VNOTE_AUTH;
const statusNode = document.getElementById("account-status");
const planDisplay = window.VNOTE_PLAN_DISPLAY || {};

function text(id, value) {
  const node = document.getElementById(id);
  if (node) node.textContent = value;
}

function width(id, used, limit) {
  const node = document.getElementById(id);
  if (!node) return;
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  node.style.width = `${percent}%`;
}

async function loadAccount() {
  if (!(await auth?.ensureReady?.())) {
    statusNode.textContent = "Supabase public config is missing.";
    return;
  }

  const session = await auth.getSession();
  if (!session) {
    window.location.href = "/login/";
    return;
  }

  await auth.notifyExtensionSession();
  const { profile } = await auth.fetchAccountProfile();
  const displayPlan = planDisplay[String(profile.plan || "free").toLowerCase()] || planDisplay.free || {};
  const summaryLimit = Number(profile.monthly_summary_limit || displayPlan.summaryLimit || 20);
  const askLimit = Number(profile.monthly_ask_limit || displayPlan.askLimit || 30);
  const summaryUsed = Number(profile.summary_used || 0);
  const askUsed = Number(profile.ask_used || 0);

  text("profile-name", profile.name || "VNOTE user");
  text("profile-email", profile.email || session.user?.email || "—");
  text("profile-plan", profile.plan === "free" ? "Free" : profile.plan);
  text("summary-usage", `${summaryUsed} / ${summaryLimit}`);
  text("ask-usage", `${askUsed} / ${askLimit}`);
  width("summary-bar", summaryUsed, summaryLimit);
  width("ask-bar", askUsed, askLimit);
  text("avatar", (profile.name || profile.email || "V").trim().slice(0, 1).toUpperCase());
  statusNode.textContent = "Signed in.";
}

document.getElementById("account-signout")?.addEventListener("click", () => auth.signOut());

loadAccount().catch((error) => {
  statusNode.textContent = error.message || "Unable to load account.";
});
