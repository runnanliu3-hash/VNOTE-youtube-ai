import "dotenv/config";
import express from "express";
import ytdl from "@distube/ytdl-core";
import { YoutubeTranscript } from "youtube-transcript";

const app = express();
const port = Number(process.env.PORT || 3000);

const siliconFlowApiKey = process.env.SILICONFLOW_API_KEY || "";
const siliconFlowApiBase = (process.env.SILICONFLOW_API_BASE || "https://api.siliconflow.cn/v1").replace(/\/$/, "");
const siliconFlowModel = process.env.SILICONFLOW_MODEL || "deepseek-ai/DeepSeek-V3.2";
const siliconFlowAsrModel = process.env.SILICONFLOW_ASR_MODEL || "FunAudioLLM/SenseVoiceSmall";

const allowedOrigins = parseList(process.env.VNOTE_ALLOWED_ORIGINS);
const rateLimitWindowMs = Number(process.env.RATE_LIMIT_WINDOW_MS || 60 * 60 * 1000);
const rateLimitMax = Number(process.env.RATE_LIMIT_MAX || 60);
const maxTranscriptChars = Number(process.env.MAX_TRANSCRIPT_CHARS || 60000);
const maxAudioBytes = Number(process.env.MAX_AUDIO_BYTES || 48 * 1024 * 1024);
const buckets = new Map();
const contextCache = new Map();

app.disable("x-powered-by");
app.use(cors);
app.use(rateLimit);
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || "512kb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "vnote-api" });
});

app.post("/summarize", async (req, res) => {
  try {
    const input = validateSummaryInput(req.body);
    const context = await getVideoContext(input);
    const summary = await callSiliconFlow([
      {
        role: "system",
        content:
          "You are VNOTE, an AI assistant for YouTube videos. Summarize only from the provided video context. Do not invent facts."
      },
      {
        role: "user",
        content: [
          `Video title: ${input.title}`,
          input.videoId ? `Video ID: ${input.videoId}` : "",
          "",
          "Create a structured summary with:",
          "1. Quick Summary",
          "2. Key Insights",
          "3. Action Items",
          "4. Important Quotes or notable moments if available",
          "",
          "Video context:",
          context.contextText
        ]
          .filter(Boolean)
          .join("\n")
      }
    ]);

    res.json({
      summary,
      sourceType: context.sourceType,
      transcriptText: context.transcriptText
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/ask", async (req, res) => {
  try {
    const input = validateAskInput(req.body);
    const context = await getVideoContext(input);
    const answer = await callSiliconFlow([
      {
        role: "system",
        content:
          "You are VNOTE, an AI assistant for YouTube videos. Answer only from the provided summary and transcript context. If the context does not contain the answer, say that the video context cannot confirm it."
      },
      {
        role: "user",
        content: [
          `Video title: ${input.title}`,
          input.videoId ? `Video ID: ${input.videoId}` : "",
          "",
          "Existing summary:",
          input.summary || "No summary provided.",
          "",
          "Video transcript/context:",
          context.contextText,
          "",
          `Question: ${input.question}`
        ]
          .filter(Boolean)
          .join("\n")
      }
    ]);

    res.json({
      answer,
      sourceType: context.sourceType,
      transcriptText: context.transcriptText
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.use((error, _req, res, _next) => {
  if (error?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large." });
  }

  if (error instanceof SyntaxError && "body" in error) {
    return res.status(400).json({ error: "Invalid JSON request body." });
  }

  return res.status(500).json({ error: "Server error." });
});

app.listen(port, () => {
  console.log(`VNOTE API listening on port ${port}`);
});

function cors(req, res, next) {
  const origin = req.headers.origin;

  if (!origin) return next();

  const isChromeExtension = origin.startsWith("chrome-extension://");
  const isAllowed =
    allowedOrigins.length === 0 ||
    allowedOrigins.includes(origin) ||
    isChromeExtension ||
    origin.startsWith("http://localhost:") ||
    origin.startsWith("http://127.0.0.1:");

  if (!isAllowed) {
    return res.status(403).json({ error: "Origin is not allowed." });
  }

  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");

  if (req.method === "OPTIONS") return res.sendStatus(204);
  return next();
}

function rateLimit(req, res, next) {
  const ip =
    req.headers["x-forwarded-for"]?.toString().split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "unknown";
  const now = Date.now();
  const bucket = buckets.get(ip) || { count: 0, resetAt: now + rateLimitWindowMs };

  if (now > bucket.resetAt) {
    bucket.count = 0;
    bucket.resetAt = now + rateLimitWindowMs;
  }

  bucket.count += 1;
  buckets.set(ip, bucket);

  res.setHeader("X-RateLimit-Limit", String(rateLimitMax));
  res.setHeader("X-RateLimit-Remaining", String(Math.max(0, rateLimitMax - bucket.count)));
  res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

  if (bucket.count > rateLimitMax) {
    return res.status(429).json({ error: "Too many requests. Please try again later." });
  }

  return next();
}

function validateSummaryInput(body) {
  const title = cleanText(body?.title, 500) || "YouTube video";
  const videoId = cleanText(body?.videoId, 128);
  const videoUrl = normalizeYoutubeUrl(body?.url || body?.videoUrl, videoId);
  const description = cleanText(body?.description, 6000);
  const captionsText = cleanText(body?.captionsText || body?.transcriptText, maxTranscriptChars);

  if (!videoId && !videoUrl && !captionsText && !description) {
    throw httpError(400, "Provide videoId, videoUrl, captionsText, transcriptText, or description.");
  }

  return { title, videoId, videoUrl, description, captionsText };
}

function validateAskInput(body) {
  const videoId = cleanText(body?.videoId, 128);
  const input = {
    title: cleanText(body?.title, 500) || "YouTube video",
    videoId,
    videoUrl: normalizeYoutubeUrl(body?.url || body?.videoUrl, videoId),
    description: cleanText(body?.description, 6000),
    transcriptText: cleanText(body?.transcriptText || body?.captionsText, maxTranscriptChars),
    sourceType: normalizeSourceType(body?.sourceType),
    summary: cleanText(body?.summary, 12000),
    question: cleanText(body?.question, 1000)
  };

  if (!input.question) {
    throw httpError(400, "question is required.");
  }

  if (!input.transcriptText && !input.summary && !input.description) {
    throw httpError(400, "Provide video context before asking a question.");
  }

  return input;
}

async function getVideoContext(input) {
  const videoId = input.videoId || extractVideoId(input.videoUrl);
  const cached = videoId ? contextCache.get(videoId) : null;
  const pageCaptions = cleanText(input.captionsText || input.transcriptText, maxTranscriptChars);

  if (pageCaptions) {
    return cacheContext(videoId, {
      sourceType: normalizeSourceType(input.sourceType) || "page_captions",
      transcriptText: pageCaptions,
      contextText: pageCaptions
    });
  }

  if (cached?.transcriptText && cached.sourceType !== "page_context") {
    return cached;
  }

  if (videoId) {
    const transcriptText = await fetchTranscriptApi(videoId);

    if (transcriptText) {
      return cacheContext(videoId, {
        sourceType: "transcript_api",
        transcriptText,
        contextText: transcriptText
      });
    }
  }

  if (videoId || input.videoUrl) {
    const audioTranscript = await transcribeYoutubeAudio(input.videoUrl || videoIdToUrl(videoId));

    if (audioTranscript) {
      return cacheContext(videoId, {
        sourceType: "audio_transcription",
        transcriptText: audioTranscript,
        contextText: audioTranscript
      });
    }
  }

  const pageContext = [
    `Title: ${input.title || "YouTube video"}`,
    input.description ? `Description: ${input.description}` : ""
  ]
    .filter(Boolean)
    .join("\n\n");

  return cacheContext(videoId, {
    sourceType: "page_context",
    transcriptText: "",
    contextText: pageContext || "Limited page context is available."
  });
}

function cacheContext(videoId, context) {
  if (videoId && context.contextText) {
    contextCache.set(videoId, context);
  }

  return context;
}

async function fetchTranscriptApi(videoId) {
  try {
    const items = await YoutubeTranscript.fetchTranscript(videoId);
    return cleanText(
      items
        .map((item) => item?.text || "")
        .join(" "),
      maxTranscriptChars
    );
  } catch (error) {
    console.log("Transcript API unavailable:", safeLogMessage(error));
    return "";
  }
}

async function transcribeYoutubeAudio(videoUrl) {
  if (!videoUrl) return "";

  try {
    const info = await ytdl.getInfo(videoUrl);
    const format = ytdl.chooseFormat(info.formats, {
      quality: "highestaudio",
      filter: "audioonly"
    });

    if (!format?.url) return "";

    const contentLength = Number(format.contentLength || 0);
    if (contentLength && contentLength > maxAudioBytes) {
      console.log(`Audio fallback skipped: file too large (${contentLength} bytes).`);
      return "";
    }

    const response = await fetch(format.url);
    if (!response.ok) return "";

    const audio = await response.arrayBuffer();
    if (!audio.byteLength || audio.byteLength > maxAudioBytes) {
      console.log(`Audio fallback skipped: downloaded size ${audio.byteLength} bytes.`);
      return "";
    }

    return transcribeAudioBuffer(audio, format.mimeType || "audio/mp4");
  } catch (error) {
    console.log("Audio transcription fallback unavailable:", safeLogMessage(error));
    return "";
  }
}

async function transcribeAudioBuffer(audio, mimeType) {
  if (!siliconFlowApiKey) {
    return "";
  }

  const form = new FormData();
  const extension = mimeType.includes("webm") ? "webm" : "mp4";
  form.append("file", new Blob([audio], { type: mimeType }), `youtube-audio.${extension}`);
  form.append("model", siliconFlowAsrModel);

  const response = await fetch(`${siliconFlowApiBase}/audio/transcriptions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${siliconFlowApiKey}`
    },
    body: form
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.log("SiliconFlow transcription failed:", response.status);
    return "";
  }

  return cleanText(data?.text || "", maxTranscriptChars);
}

async function callSiliconFlow(messages) {
  if (!siliconFlowApiKey) {
    throw httpError(503, "VNOTE API is not configured.");
  }

  const response = await fetch(`${siliconFlowApiBase}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${siliconFlowApiKey}`
    },
    body: JSON.stringify({
      model: siliconFlowModel,
      messages,
      temperature: 0.25
    })
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.log("SiliconFlow chat failed:", response.status, cleanText(data?.error?.message, 300));
    throw httpError(response.status >= 500 ? 502 : 502, "AI service request failed.");
  }

  return data?.choices?.[0]?.message?.content?.trim() || "No AI response returned.";
}

function sendError(res, error) {
  const status = Number(error?.statusCode || 500);
  const message = status >= 500 && status !== 503 ? "Server error." : error.message;
  return res.status(status).json({ error: message });
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function cleanText(value, maxLength) {
  return String(value || "")
    .replace(/\u0000/g, "")
    .trim()
    .slice(0, maxLength);
}

function normalizeSourceType(value) {
  const sourceType = cleanText(value, 80);
  if (sourceType === "transcript") return "transcript_api";
  if (sourceType === "extension-captions") return "page_captions";
  if (sourceType === "page-context") return "page_context";

  return ["page_captions", "transcript_api", "audio_transcription", "page_context"].includes(
    sourceType
  )
    ? sourceType
    : "";
}

function normalizeYoutubeUrl(value, videoId = "") {
  const raw = cleanText(value, 1000);
  if (raw) {
    try {
      const url = new URL(raw);
      if (["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"].includes(url.hostname)) {
        return url.toString();
      }
    } catch {
      return "";
    }
  }

  return videoId ? videoIdToUrl(videoId) : "";
}

function videoIdToUrl(videoId) {
  const cleanId = cleanText(videoId, 128);
  return /^[A-Za-z0-9_-]{6,20}$/.test(cleanId)
    ? `https://www.youtube.com/watch?v=${cleanId}`
    : "";
}

function extractVideoId(videoUrl) {
  try {
    const url = new URL(videoUrl);
    if (url.hostname === "youtu.be") return cleanText(url.pathname.slice(1), 128);
    return cleanText(url.searchParams.get("v"), 128);
  } catch {
    return "";
  }
}

function safeLogMessage(error) {
  return cleanText(error?.message || "unavailable", 300);
}

function parseList(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}
