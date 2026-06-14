# VNOTE One-Page Install Instructions

This is the shortest install path for non-technical users.

## 1. Download

Download the latest VNOTE ZIP from GitHub Releases.

Unzip it to:

```text
C:\VNOTE
```

## 2. Add API Key

Open:

```text
C:\VNOTE\VNOTE-server
```

Copy:

```text
.env.example
```

Rename the copy to:

```text
.env
```

Open `.env` and paste:

```env
SILICONFLOW_API_KEY=your_siliconflow_api_key_here
SILICONFLOW_API_BASE=https://api.siliconflow.cn/v1
SILICONFLOW_MODEL=deepseek-ai/DeepSeek-V3.2
```

Save it.

## 3. Start Server

Open PowerShell:

```powershell
cd C:\VNOTE\VNOTE-server
npm.cmd install
npm.cmd start
```

Keep the PowerShell window open.

## 4. Load Chrome Extension

Open Chrome:

```text
chrome://extensions/
```

Turn on **Developer mode**.

Click **Load unpacked**.

Select:

```text
C:\VNOTE\VNOTE-extension
```

## 5. Test

Open YouTube.

Click:

```text
Generate Summary
```

Then ask:

```text
What is this video about?
```

Done.

