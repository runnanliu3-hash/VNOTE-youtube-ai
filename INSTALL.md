# VNOTE Installation Guide

Install VNOTE in about 10 minutes.

VNOTE has two parts:

1. A Chrome extension
2. A local server that talks to SiliconFlow DeepSeek

You do not need to code. You only need to copy one API key and run a few commands.

## What You Need

- Google Chrome
- Windows 10 or Windows 11
- Node.js installed
- A SiliconFlow API key

## Step 1: Install Node.js

If you already have Node.js installed, skip this step.

1. Open https://nodejs.org/
2. Download the **LTS** version.
3. Install it with the default options.
4. Restart PowerShell after installation.

To check it worked, open PowerShell and run:

```powershell
node -v
npm -v
```

If both commands show version numbers, Node.js is ready.

## Step 2: Unzip VNOTE

1. Download the VNOTE release ZIP.
2. Right-click the ZIP file.
3. Click **Extract All**.
4. Put the extracted folder somewhere easy to find, for example:

```text
C:\VNOTE
```

Inside the extracted folder you should see:

```text
VNOTE-extension
VNOTE-server
```

## Step 3: Add Your SiliconFlow API Key

Open:

```text
C:\VNOTE\VNOTE-server
```

Find this file:

```text
.env.example
```

Make a copy of it and rename the copy to:

```text
.env
```

Open `.env` with Notepad and paste your SiliconFlow API key:

```env
SILICONFLOW_API_KEY=your_siliconflow_api_key_here
SILICONFLOW_API_BASE=https://api.siliconflow.cn/v1
SILICONFLOW_MODEL=deepseek-ai/DeepSeek-V3.2
```

Save the file.

Important: do not put your API key inside the Chrome extension folder.

## Step 4: Install The Local Server

Open PowerShell.

Run:

```powershell
cd C:\VNOTE\VNOTE-server
npm.cmd install
```

Wait until it finishes.

## Step 5: Start The Local Server

In the same PowerShell window, run:

```powershell
npm.cmd start
```

You should see something like:

```text
VNOTE server running: http://localhost:3000
AI provider: SiliconFlow (deepseek-ai/DeepSeek-V3.2)
```

Keep this PowerShell window open while using VNOTE.

## Step 6: Install The Chrome Extension

1. Open Chrome.
2. Go to:

```text
chrome://extensions/
```

3. Turn on **Developer mode** in the top-right corner.
4. Click **Load unpacked**.
5. Select:

```text
C:\VNOTE\VNOTE-extension
```

6. Open a YouTube video.

## Step 7: Use VNOTE

1. Open any YouTube video.
2. Click **Generate Summary**.
3. Wait for **Analyzing video...**
4. Read the summary.
5. Type a question in **Ask This Video**.
6. Click **Ask**.

## Troubleshooting

### I see “Unable to connect to VNOTE server”

The local server is not running.

Open PowerShell and run:

```powershell
cd C:\VNOTE\VNOTE-server
npm.cmd start
```

Then refresh the YouTube page.

### Chrome extension does not show the latest version

1. Open `chrome://extensions/`
2. Find VNOTE
3. Click **Reload**
4. Refresh the YouTube page

### I get an API key error

Check:

```text
C:\VNOTE\VNOTE-server\.env
```

Make sure it contains:

```env
SILICONFLOW_API_KEY=your_real_key
```

### PowerShell says npm cannot run

Use:

```powershell
npm.cmd start
```

not:

```powershell
npm start
```

## Quick Test

After installation:

1. Open a YouTube video with captions.
2. Click **Generate Summary**.
3. Ask:

```text
What is this video about?
```

If you get an answer, VNOTE is installed correctly.

