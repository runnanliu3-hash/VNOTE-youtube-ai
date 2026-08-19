import "dotenv/config";
import express from "express";

const app = express();
const port = Number(process.env.PORT || 3000);

const siliconFlowApiKey = process.env.SILICONFLOW_API_KEY || "";
const siliconFlowApiBase = (process.env.SILICONFLOW_API_BASE || "https://api.siliconflow.cn/v1").replace(/\/$/, "");
const siliconFlowModel = process.env.SILICONFLOW_MODEL || "deepseek-ai/DeepSeek-V3.2";

const allowedOrigins = parseList(process.env.VNOTE_ALLOWED_ORIGINS);
const rateLimitWindowMs = Number(process.env.RATE_LIMIT_WINDOW_MS || 60 * 60 * 1000);
const rateLimitMax = Number(process.env.RATE_LIMIT_MAX || 60);
const buckets = new Map();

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
    const context = buildVideoContext(input);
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
          context
        ]
          .filter(Boolean)
          .join("\n")
      }
    ]);

    res.json({
      summary,
      sourceType: input.captionsText ? "extension-captions" : "page-context",
      transcriptText: input.captionsText || input.description || ""
    });
  } catch (error) {
    sendError(res, error);
  }
});

app.post("/ask", async (req, res) => {
  try {
    const input = validateAskInput(req.body);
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
          input.transcriptText || input.description || "No transcript provided.",
          "",
          `Question: ${input.question}`
        ]
          .filter(Boolean)
          .join("\n")
      }
    ]);

    res.json({
      answer,
      sourceType: input.transcriptText ? "extension-captions" : "page-context"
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
  const description = cleanText(body?.description, 6000);
  const captionsText = cleanText(body?.captionsText || body?.transcriptText, 60000);

  if (!captionsText && !description) {
    throw httpError(400, "Provide captionsText, transcriptText, or description.");
  }

  return { title, videoId, description, captionsText };
}

function validateAskInput(body) {
  const input = {
    title: cleanText(body?.title, 500) || "YouTube video",
    videoId: cleanText(body?.videoId, 128),
    description: cleanText(body?.description, 6000),
    transcriptText: cleanText(body?.transcriptText || body?.captionsText, 60000),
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

function buildVideoContext(input) {
  return [input.captionsText, input.description].filter(Boolean).join("\n\n");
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
    throw httpError(
      response.status >= 500 ? 502 : response.status,
      data?.error?.message || `SiliconFlow request failed with ${response.status}.`
    );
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

function parseList(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}
