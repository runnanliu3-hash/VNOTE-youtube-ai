# GitHub Release Draft

## Release Title

VNOTE V1 - Chat with any YouTube video

## Tag

```text
v1.0.0
```

## Short Description

VNOTE V1 is the first public test release of a Chrome extension that lets users generate summaries and ask questions about YouTube videos.

## What Is VNOTE?

VNOTE is a local-first YouTube AI assistant.

Open a YouTube video, click **Generate Summary**, then ask follow-up questions in **Ask This Video**.

## What Is Included

- Chrome extension sidebar
- Generate Summary
- Ask This Video
- Structured summary format
- Local Node.js backend
- SiliconFlow DeepSeek V3.2 integration
- Transcript/context reuse between summary and Q&A
- Beginner-friendly installation guide

## What Is Not Included Yet

- User accounts
- Payments
- Cloud sync
- Watch history
- Knowledge base
- Multi-language UI

## Requirements

- Google Chrome
- Node.js
- SiliconFlow API key

## Installation

Download the ZIP file from this release and follow:

```text
INSTALL.md
```

For the shortest setup path, follow:

```text
ONE_CLICK_INSTALL.md
```

## ZIP Contents

```text
VNOTE-extension
VNOTE-server
README.md
INSTALL.md
ONE_CLICK_INSTALL.md
```

## Important

The release ZIP does not include your `.env` file or API key.

You must create:

```text
VNOTE-server\.env
```

with:

```env
SILICONFLOW_API_KEY=your_siliconflow_api_key_here
SILICONFLOW_API_BASE=https://api.siliconflow.cn/v1
SILICONFLOW_MODEL=deepseek-ai/DeepSeek-V3.2
```

## Test Flow

1. Start the local server.
2. Load the Chrome extension.
3. Open a YouTube video.
4. Click **Generate Summary**.
5. Ask a question in **Ask This Video**.

## Known Limitations

- Requires a local server
- Requires a SiliconFlow API key
- Transcript quality depends on YouTube caption availability
- V1 is designed for testing the core workflow

## Feedback Wanted

Please try VNOTE on long educational, startup, AI, tutorial, or podcast-style YouTube videos.

Useful feedback:

- Was installation clear?
- Did summary help?
- Did Ask This Video answer correctly?
- What question did you expect it to answer better?

