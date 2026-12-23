# MausBot Discord Bridge

A small Node.js bridge that connects a Discord bot to a MausBot bot through MausBot's Bot API. It holds an outbound Discord Gateway connection, relays allowed DMs and server `@mentions` to MausBot, and posts replies back in the same Discord conversation. The core bridge needs no public port.

## Features

- Fail-closed allowlists for guilds, channels, authors and DMs
- One MausBot conversation per Discord DM or channel
- Per-channel FIFO queue; waits and retries if MausBot reports the thread busy from another input
- Typing indicator refresh for long turns, plus background polling for late replies
- Inbound image attachments (PNG/JPG/GIF/WebP/BMP, up to 10 MB) downloaded and passed to MausBot as file paths
- Optional loopback-only send API for proactive posts
- Reply chunking for Discord's message length limit

## Requirements

- Node.js 22.19+
- A Discord application/bot with **Message Content Intent** enabled
- A MausBot bot with **Bot API** enabled, its full messages URL, and an API key

## How it works

```text
Discord Gateway  ->  bridge  ->  MausBot Bot API
Discord replies  <-  bridge  <-  MausBot Bot API (poll / late reply)
```

- Each DM (by author) or server channel maps to one MausBot thread, persisted in `threads.json`.
- Relayed messages are stamped with their Discord author and location so the bot can apply its trust boundary.
- One turn runs at a time per Discord channel. New messages wait in a FIFO queue. If MausBot returns `409 busy` because another client holds the thread, the bridge waits and retries within its reply deadline before reporting the thread as busy.
- Long replies are split into ordered messages. Turns that outlast the foreground wait continue in the background and are posted when ready.

## Setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create your config:

   ```bash
   cp .env.example .env
   ```

3. Fill in `.env` with your Discord IDs and MausBot API URL. At minimum: `DISCORD_OWNER_ID`, `DISCORD_GUILD_ALLOWLIST`, `DISCORD_CHANNEL_ALLOWLIST`, `DISCORD_AUTHOR_ALLOWLIST`, `DISCORD_DM_ALLOWLIST` and `MAUSBOT_API_BASE`.

4. Supply secrets through the process environment, never in Git:

   - `DISCORD_BOT_TOKEN`
   - `MAUSBOT_API_KEY`
   - optional `MAUSBOT_SEND_API_SECRET`

   The included macOS setup reads these from Keychain.

5. Start the bridge:

   ```bash
   npm start
   ```

6. Run checks:

   ```bash
   npm test
   npm run check
   ```

See `LOCAL-SETUP.example.md` for a fuller macOS walkthrough (Discord app, Keychain, launchd) and `docs/mausbot-api.md` for the Bot API contract used here.

## Configuration

See `.env.example` for the full list. The main settings:

| Variable | Purpose |
| --- | --- |
| `DISCORD_OWNER_ID` | Owner's Discord user ID; required in `mausbot` mode |
| `DISCORD_GUILD_ALLOWLIST`, `DISCORD_CHANNEL_ALLOWLIST`, `DISCORD_AUTHOR_ALLOWLIST` | Comma-separated IDs allowed to wake the bridge; fail-closed |
| `DISCORD_DM_ALLOWLIST` | Owner ID for DMs; empty disables DMs |
| `DISCORD_PEER_AUTHOR_ALLOWLIST` | Optional trusted peer bot IDs that may also wake it |
| `DISCORD_MENTION_ALLOWLIST` | IDs allowed to receive real `<@id>` pings in replies |
| `MAUSBOT_API_BASE` | Full messages URL from MausBot's Bot API settings |
| `BRAIN_MODE` | `mausbot` for this integration; other backends exist for legacy use |
| `MAUSBOT_LATE_REPLY_MS` | How long to keep polling for a late reply (default 15 min) |
| `TYPING_PULSE_MS` | Typing indicator refresh interval (default 5 s) |
| `DISCORD_ATTACHMENT_DIR` | Optional folder for inbound images |
| `SEND_API_PORT` | Loopback send API port when enabled (default 8812) |

## Security notes

- Allowlists are the boundary: only listed authors, channels and guilds should reach MausBot. A message in a server channel normally needs an `@mention`; DMs from the allowlisted owner do not.
- If the Bot API key is marked **Acts as me**, Discord messages can run owner-level tool actions. Only add peer bots or users you trust.
- Peer bots share the channel's MausBot thread. The author stamp is a prompt-level boundary, not a separate key.
- Keep tokens, API keys and `.env` out of Git, logs and chat. `.gitignore` excludes `.env`, `threads.json` and logs.

## Adapting it

- **Another bot:** use that bot's Discord token and MausBot messages URL, and its own `.env`, `threads.json` and bridge process. Do not share state between instances.
- **Another OS or secret store:** export the same environment variables before `npm start`; the macOS Keychain/launchd files are only examples.
- **Another backend:** `BRAIN_MODE` also supports `openai_compat`, `webhook`, `log_only` and `gbot` for legacy setups; this README targets `mausbot` mode.

## Limitations

- Not full-duplex: one turn at a time per Discord channel; additional messages queue.
- The queue only sees messages through this bridge. Turns started in the MausBot app or another client can make the thread busy; the bridge retries for a bounded time, then reports busy.
- Proactive sends are text-only; image attachments are inbound only.
