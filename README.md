# VNOTE

**Chat with any YouTube video.**

VNOTE is a Chrome extension that turns a YouTube video into an AI assistant. Instead of only generating a short summary, VNOTE lets you ask follow-up questions about the current video and get answers from the available video context.

It is built for people who learn from YouTube: founders, students, researchers, creators, builders, and anyone who watches long videos for useful ideas.

## Why VNOTE

YouTube is full of valuable knowledge, but long videos are hard to scan.

VNOTE helps you:

- Understand a video faster
- Extract key ideas
- Ask questions about the video
- Turn video content into notes
- Avoid rewatching the same sections repeatedly

## What You Can Do

### Generate A Structured Summary

Click **Generate Summary** and VNOTE returns:

```text
🎯 Quick Summary

📌 Key Insights

📝 Action Items

💡 Important Quotes
```

### Ask Questions About The Video

After generating a summary, ask questions like:

```text
What AI tools are mentioned?
What are the main arguments?
What should I do after watching this?
What examples does the speaker give?
What are the risks or limitations?
```

VNOTE reuses the same video context from the summary step, so Q&A stays connected to the current video.

## How It Works

```text
YouTube Video
↓
Captions / Transcript / Page Context
↓
Local VNOTE Server
↓
SiliconFlow DeepSeek V3.2
↓
Summary + Q&A
```

VNOTE keeps your API key in the local server. The Chrome extension does not contain API keys.

## Current V1 Scope

V1 is intentionally simple.

Included:

- Chrome extension sidebar
- Generate Summary
- Ask This Video
- SiliconFlow DeepSeek V3.2 integration
- Local backend server
- Transcript/context reuse between summary and Q&A

Not included yet:

- Accounts
- Payments
- Cloud sync
- Watch history
- Knowledge base
- Multi-language UI
- Complex animations

## Project Structure

```text
D:\VNOTE
├── manifest.json
├── content.js
├── style.css
└── README.md

D:\VNOTE-SERVER
├── server.js
├── package.json
├── package-lock.json
└── .env
```

## Requirements

- Google Chrome
- Node.js
- npm
- SiliconFlow API key

## Installation

### 1. Configure The Local Server

Open:

```text
D:\VNOTE-SERVER\.env
```

Add:

```env
SILICONFLOW_API_KEY=your_siliconflow_api_key
SILICONFLOW_API_BASE=https://api.siliconflow.cn/v1
SILICONFLOW_MODEL=deepseek-ai/DeepSeek-V3.2
```

### 2. Install Server Dependencies

```powershell
cd D:\VNOTE-SERVER
npm.cmd install
```

### 3. Start The Server

```powershell
cd D:\VNOTE-SERVER
npm.cmd start
```

The server runs at:

```text
http://localhost:3000
```

### 4. Load The Chrome Extension

1. Open Chrome.
2. Go to `chrome://extensions/`.
3. Enable **Developer mode**.
4. Click **Load unpacked**.
5. Select:

```text
D:\VNOTE
```

6. Open or refresh a YouTube video.

## Usage

1. Open a YouTube video.
2. Click **Generate Summary**.
3. Read the summary.
4. Ask a question in **Ask This Video**.
5. Continue asking follow-up questions.

## Troubleshooting

### Unable To Connect To VNOTE Server

Start the local server:

```powershell
cd D:\VNOTE-SERVER
npm.cmd start
```

Then refresh the YouTube page.

### Extension Did Not Update

1. Open `chrome://extensions/`
2. Click **Reload** on VNOTE
3. Refresh the YouTube video page

### Missing API Key

Check:

```text
D:\VNOTE-SERVER\.env
```

Make sure it contains:

```env
SILICONFLOW_API_KEY=your_siliconflow_api_key
```

## Development Checks

```powershell
node --check D:\VNOTE\content.js
node --check D:\VNOTE-SERVER\server.js
```

## Privacy

- API keys stay in `.env` on the local server.
- The Chrome extension does not expose API keys.
- Video context is sent to your local server.
- The local server sends prompts to SiliconFlow for AI generation.

## Release Notes

### VNOTE V1

First public test version.

Highlights:

- Chat with the current YouTube video
- Generate structured video summaries
- Ask follow-up questions
- Reuse video context between summary and Q&A
- Use DeepSeek V3.2 via SiliconFlow
- Keep setup local and simple

Known limitations:

- Requires local Node.js server
- Requires SiliconFlow API key
- Transcript quality depends on available YouTube captions/page context

## Tagline

**Chat with any YouTube video.**

