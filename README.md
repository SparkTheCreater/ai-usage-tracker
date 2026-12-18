# AI Usage Tracker

English | [中文](README.zh.md)

See DeepSeek, Kimi, Cursor, Grok Bot, Antigravity, Gemini Web, NotebookLM, and Muse usage in one place, and keep the same numbers on a desktop widget.

The browser extension collects the data. The Electron widget stays on the desktop. They exchange only a sanitized usage snapshot over the loopback address. API keys, cookies, and login credentials are never sent. Each service keeps its own billing period; the UI does not merge them into one "this month".

Browser extension popup:

<p align="center">
  <img src="docs/extension-popup.png" alt="Chrome / Edge extension popup showing usage for DeepSeek, Kimi, Cursor, Grok Bot, Antigravity, Gemini Web, NotebookLM, and Muse">
</p>

Desktop widget:

<p align="center">
  <img src="docs/desktop-widget.png" alt="Electron desktop widget showing the same sanitized usage snapshot">
</p>

## Features

- Chrome / Edge Manifest V3 extension plus a lightweight, borderless Electron widget.
- Tracks DeepSeek, the Kimi / Moonshot open platform, a Cursor subscription, Grok Bot, Antigravity, Gemini Web, NotebookLM, and Muse, each with its own period.
- Configurable provider visibility: choose which of the eight AI tools to collect and display in the extension settings (synced to the desktop widget, with optional local filtering in the widget tray menu).
- DeepSeek and Kimi can be read from a logged-in console session. An API key is optional, and is used for a more stable balance.
- Cursor and Grok Bot reuse the `cursor.com` login cookie in the same browser.
- Antigravity reads local quota usage through the desktop widget via the official `agy usage --json` CLI, with no extra API key required.
- Gemini Web reuses the `gemini.google.com` login cookie in the same browser to show 5-hour rolling and weekly quota progress.
- NotebookLM reuses your Google login session on `notebooklm.google.com` (or `notebook.google.com`) in the same browser.
- Muse reuses your browser login session on `muse.ai`.
- The widget listens on `127.0.0.1:47891`. On the same machine the extension pairs automatically; a sync token is only a manual fallback.
- Demo mode can generate a realistic snapshot and push it to the widget.

## Reset reminders

When a quota period is about to end but plenty of the current quota is still unused, the extension reminds you on refresh so the quota is not wasted. Lead time (24 hours by default), the remaining-quota threshold (50% by default), and both channels can be changed in Settings. Short periods scale the lead time down to a quarter of the period length.

- Popup reminders use browser notifications, so they only work in browsers where the notifications permission is granted.
- Email reminders never talk to SMTP directly: the extension only POSTs the reminder as JSON (`{subject, text, reminders}`) to the mail-relay webhook URL you configure in Settings, and your own relay sends the email (the relay must allow the extension's cross-origin POST and answer preflight requests). Leave the webhook URL empty to disable email reminders, and never put credentials in the URL.
- Only metrics with a percentage can tell how much quota remains; balance-only cards (DeepSeek and Kimi) do not trigger reset reminders in v1, and no percentage is invented.
- Each period and channel is reminded only once: dedupe records for expired periods are pruned automatically. If a channel fails, nothing is recorded and the next refresh retries; one failing reminder does not affect the others.

## Quick start

Requires Node.js 20 or later, Chrome or Edge for the extension, and Windows, macOS, or Linux for the widget.

```bash
npm install
npm run build
npm test
```

If Electron's install scripts need approval, run `npm install-scripts approve electron` (and `esbuild` if asked) in the project directory. Without that, the widget may build but fail to start.

### 1. Start the desktop widget

```bash
npm start -w @ai-usage-tracker/desktop-widget
```

The widget listens on `127.0.0.1:47891` and shows a tray icon. Closing the window hides it to the tray; use "Quit" in the tray menu to exit.

### 2. Load the browser extension

1. Open the Chrome / Edge extensions page and turn on Developer mode.
2. Choose "Load unpacked" and select `extension/dist`.
3. Open Settings from the toolbar icon. If the widget is already running, the sync token is filled in automatically. If pairing fails, copy the token from the tray menu and paste it there.
4. For DeepSeek and the Kimi open platform, sign in at `platform.deepseek.com`, or at `platform.kimi.com` / `platform.moonshot.cn`. An API key is optional.
5. To preview the UI first, turn on Demo mode. It builds a realistic snapshot and syncs it to the widget.

The extension refreshes on the interval you set. You can also press Refresh in the popup.

## Repository layout

```
ai-usage-tracker/
  shared/            Shared types, Shanghai-time periods, balance-snapshot estimates, and response parsers
  extension/         Chrome / Edge Manifest V3 extension
  desktop-widget/    Borderless Electron desktop widget
```

## How each service is measured

| Service | Period | How it is read | Fallback |
| --- | --- | --- | --- |
| DeepSeek | Calendar month in Beijing time | A signed-in session at `platform.deepseek.com` can read the balance (`/api/v0/users/get_user_summary`) and this month's spend (`/api/v0/usage/by_api_key/cost`, Asia/Shanghai calendar month). An API key is optional, and is used for the official balance API. | If there is no key and no console session, the UI asks you to enter an API key or sign in at platform.deepseek.com. If the session expires, it asks you to refresh the console or open the usage page first. With an official balance but no console login, spend is estimated from daily balance snapshots. |
| Kimi / Moonshot open platform | Calendar month in Beijing time | A signed-in session at `platform.kimi.com` or `platform.moonshot.cn` (international: `platform.kimi.ai`) can read the balance and this month's spend. An API key is optional, and is used for a more stable balance. An enterprise Admin Key that starts with `sk-admin-` can also pull the official daily bill (1 CNY = 100,000 units). | If there is no key and no console session, the UI asks you to open and sign in to the open-platform console. A personal key has no official monthly-spend API, so spend still prefers the console session. With an official balance but no console login, spend is estimated from daily balance snapshots. |
| Cursor subscription | Your subscription cycle (not a calendar month) | Reuses the `cursor.com` login cookie. Shows the cycle start and end, Included (Cursor) and Others (third-party) progress, and On-Demand spend. The foot of the card can expand sanitized diagnostics. | If you are signed out or fields are missing, the UI explains that and does not mix Cursor's two pools with Grok Bot. A 0% value still renders. |
| Grok Bot | Its own weekly quota cycle | Reuses the same `cursor.com` session, and reads this week's used percent and the next reset time (shown in Beijing time). | Unofficial API. On failure or empty fields, the UI points you to "Grok Bot settings → Usage & billing" (or [cursor.com/dashboard](https://cursor.com/dashboard)). It never invents a number. |
| Antigravity | Rolling 5-hour and weekly quota windows | The desktop widget runs `agy usage --json` locally and exposes only the normalized card over `127.0.0.1:47891/api/antigravity` (`X-Sync-Token` protected). Shows Gemini and Claude / GPT 5-hour and weekly usage bars plus the next reset time in Beijing time. | If the desktop widget is not running, or `agy` is not installed or signed in, the UI explains what is needed and never invents a number. |
| Gemini Web | 5-hour rolling window + weekly quota cycle | Reuses the `gemini.google.com` session in the same browser to read the 5-hour and weekly quota percentages and next reset time (shown in Beijing time). In the compact list, each window shows its own reset time after its usage (for example "5小时 0% · 12/18 13:11 重置" and "本周 8.2% · 12/23 11:11 重置"), and the row header no longer shows a single time. Automatically probes `/u/0`–`/u/3` or uses an optional `/u/N` account index from Settings. | Unofficial web endpoint. On sign-out, verification challenge, or schema drift, the UI points you to [gemini.google.com/usage](https://gemini.google.com/usage) and never invents a number. |
| NotebookLM | Independent 5-hour rolling and weekly quota windows | Reuses your Google session on `notebook.google.com` / `notebooklm.google.com` to read live compute usage (5-hour and weekly used percentages plus next reset time). | Unofficial API. If compute metering is not enabled on the account, falls back to notebook capacity (created notebooks / account limit). Never invents numbers when signed out or unavailable. |
| Muse | Independent weekly quota window | Reuses your browser login session on `muse.ai` to read weekly quota used percentage, next reset time (Asia/Shanghai), and extra quota (when present). | Unofficial API (Next.js Server Action with automatic action ID fallback discovery). Guides you to `muse.ai` (Settings → General → Usage) when signed out, region-restricted, or unavailable, and never invents numbers. |

Notes:

- All times are shown in `Asia/Shanghai` (UTC+8, no daylight saving).
- DeepSeek does not require an API key first: open and sign in at least once at [platform.deepseek.com](https://platform.deepseek.com).
- The Kimi open platform does not require an API key first: open and sign in at least once at [platform.kimi.com](https://platform.kimi.com) or [platform.moonshot.cn](https://platform.moonshot.cn) (international: [platform.kimi.ai](https://platform.kimi.ai)).
- Cursor and Grok Bot need you to be signed in to [cursor.com](https://cursor.com) in the **same browser**.
- Antigravity requires the desktop widget to be running locally and the Antigravity CLI (`agy`) to be installed and signed in.
- Gemini Web needs you to be signed in to [gemini.google.com/usage](https://gemini.google.com/usage) in the **same browser**; if you use multiple Google accounts, you can optionally specify the `/u/N` account index in Settings.
- NotebookLM needs you to be signed in to [notebooklm.google.com](https://notebooklm.google.com) (or [notebook.google.com](https://notebook.google.com)) in the **same browser**.
- Muse needs you to be signed in to [muse.ai](https://muse.ai) in the **same browser**.

## Security

- API keys and the sync token are stored only in `chrome.storage.local` on this machine. They are not written to `sync` storage, and account passwords are not saved.
- The JSON pushed to the widget contains only normalized usage cards. The server strips fields that look like secrets and checks the shape again.
- The sync server binds only `127.0.0.1`. Reading and pushing usage still requires `X-Sync-Token`. On the same machine the extension can obtain that token automatically while the widget is running. The health-check endpoint does not return the token.
- Do not commit real API keys, cookies, or `.env` files to the Git repository.

## Commands

```bash
npm run build        # Build the shared library, the extension, and the desktop widget
npm test             # Build the shared library, then run all unit tests
npm run typecheck    # TypeScript typecheck
```

Work on one package:

```bash
npm run build -w @ai-usage-tracker/extension
npm start -w @ai-usage-tracker/desktop-widget
```

After you change the extension, rebuild it and click Reload on the extensions page. After you change the widget, run `npm start -w @ai-usage-tracker/desktop-widget` again.

## Troubleshooting

**The widget stays on "Waiting for the extension to sync"**  
Confirm the widget is running. On the same machine the extension pairs and pushes usage automatically. If pairing fails, paste the token from the tray menu item "Copy sync token" into Settings.

**DeepSeek is signed in, but the balance or spend cannot be read**  
In the same browser, open and refresh [platform.deepseek.com](https://platform.deepseek.com). If needed, open the usage page once, then refresh the extension. Expand the diagnostics at the foot of the card to see HTTP status codes (they do not include the login token).

**The Kimi open platform has no balance or spend for this month**  
Sign in at `platform.kimi.com` or `platform.moonshot.cn` (international: `platform.kimi.ai`) and refresh. Domestic and international accounts and keys are separate. Do not mix them.

**Cursor or Grok Bot shows as unavailable**  
Sign in to `cursor.com` in the same browser and try again. Grok Bot uses an unofficial API; if that API changes, trust the client settings page or the dashboard.

**Antigravity shows as unavailable or not logged in**
Make sure the desktop widget is running on the same machine, and verify `agy usage --json` succeeds in your terminal. You can also set `AI_USAGE_TRACKER_AGY_BIN` if `agy` is installed in a custom path.

**Gemini Web shows as unavailable**
Open and sign in to [gemini.google.com/usage](https://gemini.google.com/usage) in the same browser and refresh. If multiple Google accounts are signed in, set the `/u/N` account index (0–9) in extension Settings. Gemini Web uses an unofficial web endpoint; if Google prompts for verification or changes the response shape, check the usage page directly.

**Port 47891 is already in use**  
The widget reports that it cannot listen on that port. Close the process that is using it and start the widget again. The extension only pushes to this fixed port.

## Development

Parsers and period math in `shared` are pure functions and are covered by unit tests. The desktop app keeps the sync server and local persistence in separate modules, so they can be tested on a Linux machine without a display. Extension adapters swallow a single-provider failure so one broken API does not blank the other cards.

## License

MIT
