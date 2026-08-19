const VNOTE_API_BASE = String(globalThis.VNOTE_CONFIG?.apiBaseUrl || "").replace(/\/$/, "");

const videoContext = {
  videoId: "",
  videoUrl: "",
  title: "",
  description: "",
  transcriptText: "",
  sourceType: "",
  lastSummary: "",
};

let currentVideoContext = {
  videoId: "",
  title: "",
  description: "",
  captionsText: "",
};

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function formatText(value) {
  return escapeHtml(value).replace(/\n/g, "<br>");
}

function compactText(value, maxLength = 45000) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function sourceStatus(sourceType, warning) {
  if (
    sourceType === "page_captions" ||
    sourceType === "transcript_api" ||
    sourceType === "audio_transcription"
  ) {
    const labels = {
      page_captions: "Using YouTube page captions.",
      transcript_api: "Using YouTube transcript.",
      audio_transcription: "Using audio transcription.",
    };

    return labels[sourceType];
  }

  if (sourceType === "page_context") {
    return "Limited context — transcript unavailable.";
  }

  return warning || "Limited context — transcript unavailable.";
}

function friendlyErrorMessage(err) {
  if (err?.message === "Failed to fetch") {
    return "Unable to connect to the VNOTE cloud API. Please try again in a moment.";
  }

  return `Something went wrong: ${escapeHtml(err?.message || "Unknown error")}`;
}

async function callVnoteApi(path, payload) {
  if (!VNOTE_API_BASE) {
    throw new Error("VNOTE API endpoint is not configured.");
  }

  const response = await fetch(`${VNOTE_API_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `VNOTE API request failed: ${response.status}`);
  }

  return data;
}

function extractJsonObject(text, marker) {
  const markerIndex = text.indexOf(marker);

  if (markerIndex === -1) {
    return null;
  }

  const start = text.indexOf("{", markerIndex);

  if (start === -1) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const char = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }

      continue;
    }

    if (char === '"') {
      inString = true;
    } else if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;

      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

function getPlayerResponse() {
  if (window.ytInitialPlayerResponse) {
    return window.ytInitialPlayerResponse;
  }

  for (const script of document.scripts) {
    const json = extractJsonObject(script.textContent || "", "ytInitialPlayerResponse");

    if (!json) {
      continue;
    }

    try {
      return JSON.parse(json);
    } catch (err) {
      console.log("Failed to parse YouTube player response:", err.message);
    }
  }

  return null;
}

function pickCaptionTrack(captionTracks) {
  return (
    captionTracks.find((track) => track.languageCode === "en") ||
    captionTracks.find((track) => track.kind !== "asr") ||
    captionTracks[0]
  );
}

async function fetchCaptionTrackText() {
  const playerResponse = getPlayerResponse();
  const captionTracks =
    playerResponse?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];

  if (!captionTracks.length) {
    return "";
  }

  const track = pickCaptionTrack(captionTracks);
  const separator = track.baseUrl.includes("?") ? "&" : "?";
  const transcriptUrl = `${track.baseUrl}${separator}fmt=json3`;
  const response = await fetch(transcriptUrl);

  if (!response.ok) {
    throw new Error(`Caption request failed: ${response.status}`);
  }

  const data = await response.json();

  return compactText(
    (data.events || [])
      .flatMap((event) => event.segs || [])
      .map((seg) => seg.utf8 || "")
      .join(" ")
  );
}

function getVisibleCaptionText() {
  return compactText(
    Array.from(document.querySelectorAll(".ytp-caption-segment"))
      .map((node) => node.innerText || node.textContent || "")
      .join(" ")
  );
}

async function buildCaptionsText() {
  try {
    const captionTrackText = await fetchCaptionTrackText();

    if (captionTrackText) {
      return captionTrackText;
    }
  } catch (err) {
    console.log("Page captions unavailable:", err.message);
  }

  return getVisibleCaptionText();
}

function getVideoInfo() {
  const videoId = new URLSearchParams(window.location.search).get("v") || "";
  const title =
    document.querySelector("yt-formatted-string.style-scope.ytd-watch-metadata")
      ?.innerText ||
    document.title.replace(" - YouTube", "") ||
    "Unknown Video";
  const description =
    document.querySelector('meta[name="description"]')?.content ||
    document.querySelector("#description-inline-expander")?.innerText ||
    "";

  return {
    title: compactText(title, 500),
    videoId,
    videoUrl: window.location.href,
    description: compactText(description, 6000),
  };
}

async function getCurrentVideoContext({ refreshCaptions = false } = {}) {
  const info = getVideoInfo();

  if (currentVideoContext.videoId !== info.videoId) {
    currentVideoContext = {
      ...info,
      captionsText: "",
    };
  } else {
    currentVideoContext = {
      ...currentVideoContext,
      ...info,
    };
  }

  if (!currentVideoContext.captionsText || refreshCaptions) {
    currentVideoContext.captionsText = await buildCaptionsText();
  }

  return currentVideoContext;
}

function renderAskArea() {
  return `
    <div id="ask-area" style="margin-top:24px;border-top:1px solid #eee;padding-top:18px;">
      <h3 style="margin-bottom:10px;">Ask This Video</h3>
      <textarea id="ask-input" rows="3" placeholder="Ask a question about this video..." style="
        width:100%;
        box-sizing:border-box;
        padding:10px;
        border:1px solid #ddd;
        border-radius:8px;
        font-size:14px;
        resize:vertical;
      "></textarea>
      <button id="ask-btn" style="
        width:100%;
        margin-top:10px;
        padding:12px;
        background:black;
        color:white;
        border:none;
        border-radius:10px;
        font-size:16px;
        cursor:pointer;
      ">Ask</button>
      <div id="ask-answer" style="margin-top:16px;line-height:1.8;"></div>
    </div>
  `;
}

function attachAskHandler() {
  const askButton = document.getElementById("ask-btn");
  const askInput = document.getElementById("ask-input");
  const askAnswer = document.getElementById("ask-answer");

  if (!askButton || !askInput || !askAnswer) {
    return;
  }

  askButton.onclick = async () => {
    const question = askInput.value.trim();

    if (!question) {
      askAnswer.innerHTML = '<p style="color:#b00020;">Please enter a question.</p>';
      return;
    }

    if (!videoContext.transcriptText && !videoContext.lastSummary) {
      askAnswer.innerHTML =
        '<p style="color:#b00020;">Please generate a summary first so VNOTE can reuse the same video context.</p>';
      return;
    }

    askButton.disabled = true;
    askButton.innerText = "Asking...";
    askAnswer.innerHTML = "Thinking...";

    try {
      const data = await callVnoteApi("/ask", {
        videoId: videoContext.videoId,
        videoUrl: videoContext.videoUrl,
        title: videoContext.title,
        description: videoContext.description,
        transcriptText: videoContext.transcriptText,
        sourceType: videoContext.sourceType,
        summary: videoContext.lastSummary,
        question,
      });

      const answer = data.answer || data.error || "No answer returned.";
      const status = sourceStatus(data.sourceType, data.warning);

      askAnswer.innerHTML = `
        <p style="margin:0 0 10px;color:#555;">${escapeHtml(status)}</p>
        <h4 style="margin:0 0 8px;">Answer</h4>
        <p style="margin:0;">${formatText(answer)}</p>
      `;
    } catch (err) {
      askAnswer.innerHTML = `
        <p style="color:red;">${friendlyErrorMessage(err)}</p>
      `;
    } finally {
      askButton.disabled = false;
      askButton.innerText = "Ask";
    }
  };
}

function createVnoteUI() {
  const panel = document.createElement("div");

  panel.style.position = "fixed";
  panel.style.top = "80px";
  panel.style.right = "20px";
  panel.style.width = "400px";
  panel.style.height = "600px";
  panel.style.backgroundColor = "white";
  panel.style.zIndex = "999999";
  panel.style.borderRadius = "12px";
  panel.style.boxShadow = "0 0 15px rgba(0,0,0,0.3)";
  panel.style.overflowY = "auto";

  panel.innerHTML = `
    <div style="
      background:black;
      color:white;
      padding:15px;
      font-size:28px;
      font-weight:bold;
      display:flex;
      justify-content:space-between;
      align-items:center;
    ">
      VNOTE
      <span id="close-vnote" style="cursor:pointer;">x</span>
    </div>

    <div style="padding:20px;">
      <h2>Video Summary</h2>

      <p id="video-id"></p>

      <button id="summarize-btn" style="
        width:100%;
        padding:15px;
        background:black;
        color:white;
        border:none;
        border-radius:10px;
        font-size:20px;
        cursor:pointer;
      ">
        Generate Summary
      </button>

      <div id="result" style="margin-top:25px;"></div>
    </div>
  `;

  document.body.appendChild(panel);

  document.getElementById("close-vnote").onclick = () => {
    panel.remove();
  };

  const { videoId } = getVideoInfo();
  document.getElementById("video-id").innerText = `Video ID: ${videoId || "Unknown"}`;

  document
    .getElementById("summarize-btn")
    .addEventListener("click", async () => {
      const resultDiv = document.getElementById("result");

      resultDiv.innerHTML = "Analyzing video...";

      try {
        const context = await getCurrentVideoContext({ refreshCaptions: true });
        const data = await callVnoteApi("/summarize", {
          title: context.title,
          videoId: context.videoId,
          videoUrl: context.videoUrl,
          description: context.description,
          captionsText: context.captionsText,
        });

        const summary = data.summary || data.error || "No summary returned.";
        const status = sourceStatus(data.sourceType, data.warning);

        videoContext.videoId = context.videoId;
        videoContext.videoUrl = context.videoUrl;
        videoContext.title = context.title;
        videoContext.description = context.description;
        videoContext.transcriptText = data.transcriptText || context.captionsText || "";
        videoContext.sourceType = data.sourceType || "";
        videoContext.lastSummary = data.summary || "";

        resultDiv.innerHTML = `
          <h3>Video Title</h3>
          <p>${escapeHtml(context.title)}</p>

          <p style="color:#555;">${escapeHtml(status)}</p>

          <h3>Summary</h3>
          <p style="line-height:1.8;">${formatText(summary)}</p>

          ${renderAskArea()}
        `;

        attachAskHandler();
      } catch (err) {
        resultDiv.innerHTML = `
          <p style="color:red;">${friendlyErrorMessage(err)}</p>
          ${renderAskArea()}
        `;
        attachAskHandler();
      }
    });
}

createVnoteUI();
