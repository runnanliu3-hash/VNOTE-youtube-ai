import "dotenv/config";
import express from "express";
import ytdl from "@distube/ytdl-core";
import { YoutubeTranscript } from "youtube-transcript";
import { Environment, Paddle, WebhooksValidator } from "@paddle/paddle-node-sdk";
import { fetchTranscript } from "./transcriptProvider.js";
import { authenticateRequest } from "./auth.js";
import { assertUsageAvailable, incrementUsage, publicProfile, refreshBillingCycle } from "./usage.js";
import { recordPaddleTransaction, subscriptionSnapshot, updatePaddleEntitlement } from "./subscription.js";
import { recordAiUsageEvent } from "./analytics.js";
import {
  PADDLE_API_KEY,
  PADDLE_CLIENT_TOKEN,
  PADDLE_ENVIRONMENT,
  PADDLE_PRICE_ID,
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
  VNOTE_API_BASE_URL
} from "./config.js";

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
const askMaxTokens = Number(process.env.ASK_MAX_TOKENS || 2400);
const aiRequestTimeoutMs = Number(process.env.AI_REQUEST_TIMEOUT_MS || 85_000);
const buckets = new Map();
const contextCache = new Map();
const paddle = PADDLE_API_KEY ? new Paddle(PADDLE_API_KEY, { environment: Environment.sandbox }) : null;
const paddleWebhookValidator = new WebhooksValidator();

app.disable("x-powered-by");
app.use(cors);
app.use(rateLimit);
app.post("/api/paddle/webhook", express.raw({ type: "application/json", limit: "256kb" }), handlePaddleWebhook);
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || "512kb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, service: "vnote-api" });
});

app.get("/api/public-config", (req, res) => {
  res.json({
    apiBaseUrl: VNOTE_API_BASE_URL || requestBaseUrl(req),
    supabaseUrl: SUPABASE_URL || "",
    supabasePublishableKey: SUPABASE_PUBLISHABLE_KEY || ""
  });
});

app.get("/me", authenticateRequest, async (req, res, next) => {
  try {
    const profile = await refreshBillingCycle(req.profile);
    res.json({
      profile: publicProfile(profile),
      subscription: subscriptionSnapshot(profile)
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/paddle/config", authenticateRequest, async (req, res, next) => {
  try {
    if (!paddle || !PADDLE_CLIENT_TOKEN || !PADDLE_PRICE_ID) {
      throw httpError(503, "Paddle checkout is not configured.");
    }

    const profile = await refreshBillingCycle(req.profile);
    res.json({
      environment: PADDLE_ENVIRONMENT,
      clientToken: PADDLE_CLIENT_TOKEN,
      priceId: PADDLE_PRICE_ID,
      customer: {
        email: req.user.email || profile.email || ""
      },
      customData: {
        user_id: req.user.id
      }
    });
  } catch (error) {
    next(error);
  }
});

app.post("/summarize", authenticateRequest, async (req, res) => {
  try {
    const profile = await refreshBillingCycle(req.profile);
    assertUsageAvailable(profile, "summary");
    const input = validateSummaryInput(req.body);
    const context = await getVideoContext(input);
    const summaryResponse = await callSiliconFlow([
      {
        role: "system",
        content:
          [
            "You are VNOTE, an AI assistant for YouTube videos.",
            "Summarize only from the provided transcript. Do not invent facts.",
            "Always write the entire summary in English, regardless of the video's language, title, transcript language, or user interface language.",
            "All headings, quick summaries, key insights, action items, notable moments, and any other summary content must be in English.",
            "Keep names, brand names, and technical terms accurate.",
            emojiStyleInstruction(),
            "Do not output Chinese or automatically choose the response language."
          ].join(" ")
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
    const summary = summaryResponse.content;
    await recordAiUsageEvent({
      userId: profile.id,
      requestType: "summary",
      model: summaryResponse.model,
      usage: summaryResponse.usage,
      transcriptSource: context.sourceType,
      transcriptRequested: context.transcriptRequested,
      transcriptSuccess: context.transcriptSuccess,
      videoId: input.videoId || extractVideoId(input.videoUrl),
      success: true
    });
    const updatedProfile = await incrementUsage(profile.id, "summary");

    res.json({
      summary,
      sourceType: context.sourceType,
      transcriptText: context.transcriptText,
      transcriptProvider: context.transcriptProvider || "",
      profile: publicProfile(updatedProfile)
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/ask", authenticateRequest, async (req, res) => {
  try {
    const profile = await refreshBillingCycle(req.profile);
    assertUsageAvailable(profile, "ask");
    const input = validateAskInput(req.body);
    const questionMode = classifyQuestion(input.question);
    const context = questionMode === "general" ? null : await getVideoContext(input);
    const answerResponse = await callSiliconFlow(buildAskMessages({ input, context, questionMode }), {
      maxTokens: askMaxTokens
    });
    const answer = answerResponse.content;
    await recordAiUsageEvent({
      userId: profile.id,
      requestType: "ask",
      model: answerResponse.model,
      usage: answerResponse.usage,
      transcriptSource: context?.sourceType || "general_knowledge",
      transcriptRequested: Boolean(context),
      transcriptSuccess: context ? Boolean(context.transcriptText) : null,
      videoId: input.videoId || extractVideoId(input.videoUrl),
      success: true
    });
    const updatedProfile = await incrementUsage(profile.id, "ask");

    res.json({
      answer,
      sourceType: context?.sourceType || "general_knowledge",
      transcriptText: context?.transcriptText || "",
      transcriptProvider: context?.transcriptProvider || "",
      profile: publicProfile(updatedProfile)
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.use((error, _req, res, _next) => {
  if (error?.statusCode) {
    return sendError(res, error);
  }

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
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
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

async function handlePaddleWebhook(req, res) {
  try {
    const signature = req.headers["paddle-signature"]?.toString() || "";
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : String(req.body || "");
    const webhookSecret = process.env.PADDLE_WEBHOOK_SECRET || "";

    if (!webhookSecret || !signature || !rawBody) {
      return res.status(401).json({ error: "Invalid Paddle webhook signature." });
    }

    const valid = await paddleWebhookValidator.isValidSignature(rawBody, webhookSecret, signature);
    if (!valid) {
      return res.status(401).json({ error: "Invalid Paddle webhook signature." });
    }

    const event = JSON.parse(rawBody);
    await processPaddleEvent(event);
    return res.json({ ok: true });
  } catch (error) {
    console.log("Paddle webhook failed:", safeLogMessage(error));
    return res.status(400).json({ error: "Unable to process Paddle webhook." });
  }
}

async function processPaddleEvent(event) {
  const eventType = event?.event_type || event?.type || "";
  const data = event?.data || {};

  if (!["transaction.completed", "subscription.created", "subscription.updated", "subscription.canceled"].includes(eventType)) {
    return;
  }

  const details = paddleSubscriptionDetails(eventType, data);

  if (eventType === "transaction.completed") {
    await recordPaddleTransaction(details);
    return;
  }

  await updatePaddleEntitlement(details);
  console.log("Paddle webhook processed:", eventType, {
    userId: details.userId || "missing",
    subscriptionId: details.subscriptionId || "missing",
    status: details.subscriptionStatus || "missing"
  });
}

function paddleSubscriptionDetails(eventType, data) {
  const customData = data.custom_data || data.customData || {};
  const subscriptionId =
    data.subscription_id ||
    data.subscriptionId ||
    data.id ||
    data.items?.[0]?.subscription_id ||
    "";

  return {
    userId: customData.user_id || customData.userId || "",
    customerId: data.customer_id || data.customerId || "",
    subscriptionId,
    subscriptionStatus: eventType === "transaction.completed" ? data.status : data.status
  };
}

function validateSummaryInput(body) {
  const title = cleanText(body?.title, 500) || "YouTube video";
  const videoId = cleanText(body?.videoId, 128);
  const videoUrl = normalizeYoutubeUrl(body?.url || body?.videoUrl, videoId);
  const description = cleanText(body?.description, 6000);
  const captionsText = cleanText(body?.captionsText || body?.transcriptText, maxTranscriptChars);

  if (!videoId && !videoUrl && !captionsText) {
    throw httpError(400, "Provide videoId, videoUrl, captionsText, or transcriptText.");
  }

  return { title, videoId, videoUrl, description, captionsText, language: cleanText(body?.language, 20) };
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
    question: cleanText(body?.question, 1000),
    language: cleanText(body?.language, 20),
    history: normalizeConversationHistory(body?.history)
  };

  if (!input.question) {
    throw httpError(400, "question is required.");
  }

  return input;
}

async function getVideoContext(input) {
  const videoId = input.videoId || extractVideoId(input.videoUrl);
  const cached = videoId ? contextCache.get(videoId) : null;
  const pageCaptions = cleanText(input.captionsText || input.transcriptText, maxTranscriptChars);

  if (cached?.transcriptText && cached.sourceType !== "page_context") {
    return cached;
  }

  if (videoId || input.videoUrl) {
    const transcript = await fetchTranscript({
      videoId,
      videoUrl: input.videoUrl || videoIdToUrl(videoId),
      maxChars: maxTranscriptChars
    });

    if (transcript?.text) {
      return cacheContext(videoId, {
        sourceType: transcript.sourceType || "supadata",
        transcriptProvider: transcript.provider || "supadata",
        transcriptText: transcript.text,
        transcriptSegments: transcript.segments || [],
        contextText: transcript.text,
        transcriptRequested: true,
        transcriptSuccess: true
      });
    }
  }

  if (pageCaptions) {
    return cacheContext(videoId, {
      sourceType: normalizeSourceType(input.sourceType) || "page_captions",
      transcriptProvider: "browser_live_captions",
      transcriptText: pageCaptions,
      contextText: pageCaptions,
      transcriptRequested: Boolean(videoId || input.videoUrl),
      transcriptSuccess: true
    });
  }

  throw httpError(422, "Transcript unavailable. Please try a captioned public YouTube video.");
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

async function callSiliconFlow(messages, options = {}) {
  if (!siliconFlowApiKey) {
    throw httpError(503, "VNOTE API is not configured.");
  }

  const payload = {
    model: siliconFlowModel,
    messages,
    temperature: 0.35
  };

  if (Number.isFinite(options.maxTokens) && options.maxTokens > 0) {
    payload.max_tokens = Math.floor(options.maxTokens);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), aiRequestTimeoutMs);
  let response;

  try {
    response = await fetch(`${siliconFlowApiBase}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${siliconFlowApiKey}`
      },
      signal: controller.signal,
      body: JSON.stringify(payload)
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw httpError(504, "AI request timed out. Please try again later.");
    }

    throw error;
  } finally {
    clearTimeout(timeoutId);
  }

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.log("SiliconFlow chat failed:", response.status, cleanText(data?.error?.message, 300));
    throw httpError(502, "AI request failed. Please try again later.");
  }

  return {
    content: data?.choices?.[0]?.message?.content?.trim() || "No AI response returned.",
    usage: data?.usage || null,
    model: data?.model || siliconFlowModel
  };
}

function sendError(res, error) {
  const status = Number(error?.statusCode || 500);
  const message = status >= 500 && status !== 503 ? "Server error." : error.message;
  return res.status(status).json({ error: message, code: error?.code || message });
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

  return ["supadata", "page_captions", "transcript_api", "audio_transcription", "page_context"].includes(
    sourceType
  )
    ? sourceType
    : "";
}

function normalizeConversationHistory(value) {
  if (!Array.isArray(value)) return [];

  return value
    .slice(-8)
    .map((item) => {
      const role = item?.role === "assistant" ? "assistant" : "user";
      const content = cleanText(item?.content, 2000);
      return content ? { role, content } : null;
    })
    .filter(Boolean);
}

function buildAskMessages({ input, context, questionMode }) {
  return [
    {
      role: "system",
      content: [
        "You are VNOTE: ChatGPT + encyclopedia + private tutor beside a YouTube video.",
        "The transcript is context, not a knowledge boundary.",
        "Use your general knowledge whenever it helps answer the user's question.",
        "For general knowledge questions, answer directly without discussing whether the transcript contains the answer.",
        "For video-specific questions, use the transcript as the primary source and supplement it with general knowledge when useful.",
        "For mixed questions, clearly distinguish what comes from general knowledge from what is supported by the current video's transcript or summary.",
        "Never say the video lacks information unless the user specifically asks whether the video mentions something or asks for a claim about the video.",
        "Explain concepts like an excellent teacher and encyclopedia: accurate, structured, clear, easy to understand, and sufficiently detailed.",
        "Use Markdown headings, bullet points, bold keywords, and occasional relevant emojis when they improve readability.",
        "Never artificially shorten an explanation when the question benefits from depth.",
        "Adapt answer length to the question: simple factual questions are usually 100-250 Chinese characters, concept explanations 300-600 Chinese characters, and complex or why/how questions 500-1000 Chinese characters unless the user asks otherwise.",
        "Avoid generic AI boilerplate, disclaimers, and openings like 'based on the provided information'.",
        "Examples: User asks '钟馗是谁？' Answer from general knowledge with structured background, cultural meaning, and a simple explanation. User asks '这个视频的核心观点是什么？' Use the transcript first. User asks '视频里的观点和现代神经科学一致吗？' Combine transcript-supported video claims with general neuroscience knowledge.",
        emojiStyleInstruction(),
        askModeInstruction(questionMode),
        `Write the response in ${responseLanguage(input.language)}.`
      ].join(" ")
    },
    {
      role: "user",
      content: askUserPrompt({ input, context, questionMode })
    }
  ];
}

function askUserPrompt({ input, context, questionMode }) {
  const common = [
    `Current question: ${input.question}`,
    "",
    "Recent conversation:",
    formatConversationHistory(input.history)
  ];

  if (questionMode === "general") {
    return [
      ...common,
      "",
      "This is a normal general-knowledge question. Answer directly from your own knowledge.",
      "Do not mention whether the transcript contains the answer."
    ].join("\n");
  }

  return [
    `Video title: ${input.title}`,
    input.videoId ? `Video ID: ${input.videoId}` : "",
    "",
    "Existing video summary:",
    input.summary || "No summary provided.",
    "",
    "Video transcript:",
    context?.contextText || "Transcript unavailable.",
    "",
    ...common,
    "",
    questionMode === "mixed"
      ? "This question asks for both general knowledge and a connection to the current video. Explain the general concept fully, then connect it to transcript-supported video facts."
      : "This question asks about the current video. Use the transcript and summary as the primary source for video claims, and add helpful general knowledge when it clarifies the answer."
  ]
    .filter(Boolean)
    .join("\n");
}

function formatConversationHistory(history) {
  if (!history?.length) return "No previous conversation.";

  return history
    .map((item) => `${item.role === "assistant" ? "Assistant" : "User"}: ${item.content}`)
    .join("\n");
}

function classifyQuestion(question) {
  const text = cleanText(question, 1000).toLowerCase();
  const mentionPattern =
    /(这个视频|视频|片中|本片|作者|演讲者|博主|up主|speaker|creator|author|this video|the video).{0,24}(提到|讲到|说到|mention|mentioned|talk about|refer to)|有没有.{0,24}(提到|讲到|说到|mention|mentioned)|提到.{0,24}(吗|没有|没有\?|了吗)|mentioned in/i;
  const videoPattern =
    /(视频|作者|演讲者|博主|up主|刚才|这个观点|这个方法|这段|他说|她说|这期|本片|video|speaker|creator|author|he said|she said|in this video|the video|according to)/i;
  const generalPattern =
    /(什么是|是谁|是什么意思|解释|定义|原理|为什么|如何理解|what is|who is|what are|define|explain|meaning of|how does|why does)/i;
  const mixedPattern =
    /(关系|联系|靠谱吗|依据|对比|结合|和这个视频|跟这个视频|这个视频.*关系|这个视频.*联系|relationship|relate|connection|compare|evidence)/i;

  if (mentionPattern.test(text)) return "video";

  const isVideo = videoPattern.test(text);
  const isGeneral = generalPattern.test(text);
  const isMixed = mixedPattern.test(text);

  if ((isVideo && isGeneral) || (isVideo && isMixed)) return "mixed";
  if (isVideo) return "video";
  return "general";
}

function askModeInstruction(mode) {
  if (mode === "general") {
    return [
      "Routing note: this is a general-knowledge question.",
      "Do not turn it into a video transcript lookup.",
      "Answer as a knowledgeable teacher."
    ].join(" ");
  }

  if (mode === "video") {
    return [
      "Routing note: this is a video-specific question.",
      "Use the transcript as the source of truth for what the video says.",
      "You may add outside knowledge to explain or evaluate the video's claims, but label it as explanation or analysis rather than something the video said."
    ].join(" ");
  }

  return [
    "Routing note: this is a mixed question.",
    "Use general knowledge for general facts and transcript-supported details for the video connection."
  ].join(" ");
}

function emojiStyleInstruction() {
  return [
    "Use a small number of tasteful emojis when they improve readability or structure.",
    "Prefer emojis in headings or key labels, such as 🧠, 🔥, 💡, 🎯, 📌, ⚠️, or ✅.",
    "Do not add emojis to every sentence, do not stack multiple emojis, and keep serious or technical answers restrained.",
    "Usually use 1 to 5 emojis per answer, fewer for short or formal answers.",
    "Keep the tone clear, professional, concise, and not promotional."
  ].join(" ");
}

function responseLanguage(value) {
  return /^zh/i.test(cleanText(value, 20)) ? "Chinese" : "English";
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

function requestBaseUrl(req) {
  const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https").split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return host ? `${proto}://${host}` : "";
}
