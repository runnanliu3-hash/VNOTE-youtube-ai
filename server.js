const express = require("express");
const cors = require("cors");
require("dotenv").config();

const { YoutubeTranscript } = require("youtube-transcript");

const app = express();
const PORT = process.env.PORT || 3000;
const SILICONFLOW_API_BASE =
  process.env.SILICONFLOW_API_BASE || "https://api.siliconflow.cn/v1";
const SILICONFLOW_MODEL =
  process.env.SILICONFLOW_MODEL || "deepseek-ai/DeepSeek-V3.2";
const MAX_TRANSCRIPT_CHARS = Number(process.env.MAX_TRANSCRIPT_CHARS || 45000);

const transcriptCache = new Map();

app.use(cors());
app.use(express.json({ limit: "2mb" }));

function cleanText(value, maxLength = MAX_TRANSCRIPT_CHARS) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function getWarning(sourceType) {
  const warnings = {
    page_captions: "Based on YouTube captions found on the page.",
    transcript: "Based on YouTube transcript.",
    page_context: "Transcript unavailable. Using page context instead.",
  };

  return warnings[sourceType] || warnings.page_context;
}

function getSourceLabel(sourceType) {
  const labels = {
    page_captions: "YouTube page captions",
    transcript: "YouTube transcript",
    page_context: "page context",
  };

  return labels[sourceType] || labels.page_context;
}

function cacheKey(videoId) {
  return String(videoId || "").trim();
}

function getCachedTranscript(videoId) {
  const key = cacheKey(videoId);

  if (!key) {
    return null;
  }

  const cached = transcriptCache.get(key);

  if (!cached || !cached.transcript) {
    return null;
  }

  return cached;
}

function setCachedTranscript(videoId, context) {
  const key = cacheKey(videoId);

  if (!key || !context.transcript) {
    return;
  }

  const previous = transcriptCache.get(key) || {};

  transcriptCache.set(key, {
    ...previous,
    transcript: context.transcript,
    sourceType: context.sourceType,
    warning: context.warning,
    createdAt: Date.now(),
  });
}

function setCachedSummary(videoId, summary) {
  const key = cacheKey(videoId);

  if (!key || !summary) {
    return;
  }

  const previous = transcriptCache.get(key) || {};

  transcriptCache.set(key, {
    ...previous,
    summary,
    summaryCreatedAt: Date.now(),
  });
}

function getCachedSummary(videoId) {
  const key = cacheKey(videoId);

  if (!key) {
    return "";
  }

  return transcriptCache.get(key)?.summary || "";
}

async function fetchYoutubeTranscript(videoId) {
  const transcriptData = await YoutubeTranscript.fetchTranscript(videoId);
  return cleanText(transcriptData.map((item) => item.text).join(" "));
}

async function getVideoContext({
  title,
  videoId,
  description = "",
  captionsText = "",
}) {
  const context = {
    title: cleanText(title || "Unknown Video", 500),
    videoId,
    description: cleanText(description, 6000),
    transcript: "",
    sourceType: "page_context",
    warning: getWarning("page_context"),
    errors: [],
  };

  const cached = getCachedTranscript(videoId);

  if (cached) {
    return {
      ...context,
      transcript: cached.transcript,
      sourceType: cached.sourceType,
      warning: cached.warning,
    };
  }

  const pageCaptions = cleanText(captionsText);

  if (pageCaptions) {
    context.transcript = pageCaptions;
    context.sourceType = "page_captions";
    context.warning = getWarning("page_captions");
    setCachedTranscript(videoId, context);
    console.log("Using YouTube captions from page:", pageCaptions.length);
    return context;
  }

  if (videoId) {
    try {
      const transcript = await fetchYoutubeTranscript(videoId);

      if (transcript) {
        context.transcript = transcript;
        context.sourceType = "transcript";
        context.warning = getWarning("transcript");
        setCachedTranscript(videoId, context);
        console.log("Using YouTube transcript API:", transcript.length);
        return context;
      }

      context.errors.push("YouTube transcript API returned empty text.");
    } catch (err) {
      context.errors.push(`YouTube transcript failed: ${err.message}`);
      console.log("YouTube transcript unavailable:", err.message);
    }
  }

  return context;
}

async function callSiliconFlow(messages) {
  if (!process.env.SILICONFLOW_API_KEY) {
    throw new Error("Missing SILICONFLOW_API_KEY.");
  }

  const response = await fetch(`${SILICONFLOW_API_BASE}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.SILICONFLOW_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: SILICONFLOW_MODEL,
      messages,
      temperature: 0.2,
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error?.message || `SiliconFlow request failed: ${response.status}`);
  }

  return data.choices?.[0]?.message?.content || JSON.stringify(data);
}

function buildFallbackContext(context) {
  return `
Title:
${context.title}

Description:
${context.description || "No description available."}
`;
}

function buildSummaryMessages(context) {
  if (context.transcript) {
    return [
      {
        role: "system",
        content:
          "You are VNOTE, a YouTube AI assistant. Summarize ONLY using the transcript. Output in English. Be concise and useful. Do not invent facts.",
      },
      {
        role: "user",
        content: `
Video title:
${context.title}

Transcript source:
${getSourceLabel(context.sourceType)}

Transcript:
${context.transcript}

Use exactly this format:

🎯 Quick Summary

📌 Key Insights

📝 Action Items

💡 Important Quotes
`,
      },
    ];
  }

  return [
    {
      role: "system",
      content:
        "You are VNOTE, a YouTube AI assistant. No transcript is available. Summarize only using the title and description. Output in English. Clearly state that accuracy is limited.",
    },
    {
      role: "user",
      content: `
${buildFallbackContext(context)}

Use exactly this format:

🎯 Quick Summary

📌 Key Insights

📝 Action Items

💡 Important Quotes
`,
    },
  ];
}

function buildAskMessages(context, question) {
  const limitedQuestion = cleanText(question, 1000);

  if (context.contextText) {
    return [
      {
        role: "system",
        content:
          'You are a helpful AI assistant answering questions about a YouTube video. Use the available video context to answer the user\'s question. If the transcript is available, answer based on the transcript. If only title/description/summary are available, still provide the best possible answer, but clearly say: "Based on the available page context..." Do not answer with only one sentence unless the question is extremely simple. Use this structure:\\n\\nAnswer:\\n...\\n\\nDetails:\\n- ...\\n- ...\\n- ...\\n\\nPractical Use:\\n...\\n\\nDo not use keyword matching. Use semantic understanding. Output in English.',
      },
      {
        role: "user",
        content: `
Video title:
${context.title}

Transcript source:
${getSourceLabel(context.sourceType)}

Available context:
${context.contextText}

User question:
${limitedQuestion}
`,
      },
    ];
  }

  return [
    {
      role: "system",
      content:
        'You are a helpful AI assistant answering questions about a YouTube video. Use the available video context to answer the user\'s question. Only title/description/page context are available, so clearly say: "Based on the available page context..." Still provide the best possible answer. Do not answer with only one sentence unless the question is extremely simple. Use this structure:\\n\\nAnswer:\\n...\\n\\nDetails:\\n- ...\\n- ...\\n- ...\\n\\nPractical Use:\\n...\\n\\nDo not use keyword matching. Use semantic understanding. Output in English.',
    },
    {
      role: "user",
      content: `
${buildFallbackContext(context)}

Question:
${limitedQuestion}
`,
    },
  ];
}

app.post("/summarize", async (req, res) => {
  const { title = "Unknown Video", videoId, description = "", captionsText = "" } = req.body;

  if (!videoId) {
    return res.status(400).json({
      error: "Missing videoId.",
      sourceType: "page_context",
      warning: getWarning("page_context"),
    });
  }

  const context = await getVideoContext({ title, videoId, description, captionsText });

  try {
    const summary = await callSiliconFlow(buildSummaryMessages(context));
    const transcriptText = context.transcript || "";

    setCachedSummary(videoId, summary);

    console.log("SUMMARY SOURCE:", context.sourceType);
    console.log("SUMMARY TRANSCRIPT LENGTH:", transcriptText.length);

    res.json({
      summary,
      transcriptText,
      sourceType: context.sourceType,
      warning: context.warning,
      model: SILICONFLOW_MODEL,
    });
  } catch (err) {
    console.log("Summary failed:", err.message);

    res.status(500).json({
      error: "Summary failed: " + err.message,
      sourceType: context.sourceType,
      warning: context.warning,
      model: SILICONFLOW_MODEL,
    });
  }
});

app.post("/ask", async (req, res) => {
  const {
    title = "Unknown Video",
    videoId,
    description = "",
    captionsText = "",
    transcriptText = "",
    sourceType = "",
    summary = "",
    question = "",
  } = req.body;

  if (!videoId) {
    return res.status(400).json({
      error: "Missing videoId.",
      sourceType: "page_context",
      warning: getWarning("page_context"),
    });
  }

  if (!cleanText(question, 1000)) {
    return res.status(400).json({
      error: "Please enter a question.",
      sourceType: "page_context",
      warning: getWarning("page_context"),
    });
  }

  const cleanTranscriptText = cleanText(transcriptText);
  const cleanSummary = cleanText(summary || getCachedSummary(videoId), 12000);
  const context = cleanTranscriptText
    ? {
        title: cleanText(title || "Unknown Video", 500),
        videoId,
        description: cleanText(description, 6000),
        transcript: cleanTranscriptText,
        contextText: cleanSummary
          ? `
Transcript:
${cleanTranscriptText}

Summary generated from the same transcript:
${cleanSummary}
`
          : cleanTranscriptText,
        sourceType: sourceType || "transcript",
        warning: getWarning(sourceType || "transcript"),
      }
    : await getVideoContext({ title, videoId, description, captionsText });

  if (!context.contextText) {
    if (context.transcript) {
      context.contextText = context.transcript;
    } else if (cleanSummary) {
      context.contextText = `
Answer is based on available summary/page context, not full transcript.

Summary:
${cleanSummary}

Title:
${context.title}

Description:
${context.description || "No description available."}
`;
      context.sourceType = "page_context";
      context.warning =
        "Answer is based on available summary/page context, not full transcript.";
    } else {
      context.contextText = buildFallbackContext(context);
      context.sourceType = "page_context";
      context.warning =
        "Answer is based on page context only. Accuracy may be limited.";
    }
  }

  console.log("ASK QUESTION:", question);
  console.log("ASK SOURCE:", context.sourceType);
  console.log("ASK CONTEXT LENGTH:", context.contextText.length);
  console.log("ASK CONTEXT PREVIEW:", context.contextText.slice(0, 500));

  try {
    const answer = await callSiliconFlow(buildAskMessages(context, question));

    res.json({
      answer,
      sourceType: context.sourceType,
      warning: context.warning,
      model: SILICONFLOW_MODEL,
    });
  } catch (err) {
    console.log("Ask failed:", err.message);

    res.status(500).json({
      error: "Ask failed: " + err.message,
      sourceType: context.sourceType,
      warning: context.warning,
      model: SILICONFLOW_MODEL,
    });
  }
});

app.listen(PORT, () => {
  console.log(`VNOTE server running: http://localhost:${PORT}`);
  console.log(`AI provider: SiliconFlow (${SILICONFLOW_MODEL})`);
});
