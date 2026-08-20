const DEFAULT_SUPADATA_BASE = "https://api.supadata.ai/v1";

export async function fetchTranscript({ videoUrl, videoId, maxChars = 60000 }) {
  const provider = String(process.env.TRANSCRIPT_PROVIDER || "").trim().toLowerCase();

  if (provider === "supadata") {
    return fetchSupadataTranscript({ videoUrl, videoId, maxChars });
  }

  return null;
}

async function fetchSupadataTranscript({ videoUrl, videoId, maxChars }) {
  const apiKey = process.env.SUPADATA_API_KEY || "";
  const apiBase = (process.env.SUPADATA_API_BASE || DEFAULT_SUPADATA_BASE).replace(/\/$/, "");
  const url = videoUrl || videoIdToUrl(videoId);

  if (!apiKey || !url) return null;

  const endpoint = new URL(`${apiBase}/transcript`);
  endpoint.searchParams.set("url", url);
  endpoint.searchParams.set("mode", "auto");

  const response = await fetch(endpoint, {
    headers: {
      Accept: "application/json",
      "x-api-key": apiKey
    }
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.log("Supadata transcript unavailable:", response.status, safeLog(data?.error || data?.message));
    return null;
  }

  if (data?.jobId || data?.id) {
    return pollSupadataJob({
      apiBase,
      apiKey,
      jobId: data.jobId || data.id,
      maxChars
    });
  }

  return normalizeSupadataResponse(data, maxChars);
}

async function pollSupadataJob({ apiBase, apiKey, jobId, maxChars }) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    await sleep(2500);

    const response = await fetch(`${apiBase}/transcript/${encodeURIComponent(jobId)}`, {
      headers: {
        Accept: "application/json",
        "x-api-key": apiKey
      }
    });
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.log("Supadata transcript job unavailable:", response.status, safeLog(data?.error || data?.message));
      return null;
    }

    const status = String(data?.status || "").toLowerCase();
    if (["failed", "error"].includes(status)) return null;

    const transcript = normalizeSupadataResponse(data, maxChars);
    if (transcript?.text) return transcript;
  }

  return null;
}

function normalizeSupadataResponse(data, maxChars) {
  const content = data?.content ?? data?.transcript ?? data?.text ?? data?.result?.content;
  const segments = normalizeContentSegments(content);
  const text = cleanText(
    segments.length ? segments.map((segment) => segment.text).join("\n") : String(content || ""),
    maxChars
  );

  if (!text) return null;

  return {
    provider: "supadata",
    sourceType: "supadata",
    language: data?.lang || data?.language || "",
    segments,
    text
  };
}

function normalizeContentSegments(content) {
  if (!Array.isArray(content)) return [];

  return content
    .map((item, index) => {
      const text = cleanText(item?.text || item?.content || item?.sentence || "", 2000);
      const offset = Number(item?.offset ?? item?.start ?? item?.startTime ?? index);
      const start = Number.isFinite(offset) ? (offset > 1000 ? offset / 1000 : offset) : index;
      return text ? { start: Math.round(start * 10) / 10, text } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.start - b.start);
}

function videoIdToUrl(videoId) {
  const cleanId = cleanText(videoId, 128);
  return /^[A-Za-z0-9_-]{6,20}$/.test(cleanId)
    ? `https://www.youtube.com/watch?v=${cleanId}`
    : "";
}

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLength);
}

function safeLog(value) {
  return cleanText(typeof value === "string" ? value : JSON.stringify(value || ""), 300);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
