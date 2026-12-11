# Claudeface

Local mission control for Claude Code: every project and session in one dark window,
with live agent activity, plain-English summaries, and alerts when Claude needs you.
Runs only on this Mac (http://127.0.0.1:4777); nothing connects anywhere new.

## Open it
- Double-click **Claudeface** in `~/Applications` (drag it to the Dock), or
- run `claudeface` in any terminal.

`claudeface stop` shuts it down (and closes its sessions). `claudeface restart` reloads it after code changes.

## Shortcuts
⌥N new session · ⌥1–9 switch tabs · ⌥[ / ⌥] previous/next project · ⌥O overview · ⌥B activity panel ·
Shift+Enter newline · double-click a tab to rename it.

## How it works
- `server.js` runs your real `claude` in a pseudo-terminal per session and streams it to the page.
- Each session is started with `--settings data/hub-settings.json`, which adds hooks that post
  tool/agent/stop events to the server (`hooks/emit.sh`). Your own settings and plugins still load.
- After each reply, a quick tool-less Haiku call writes the session's title and summary.
- Projects and past-session summaries live in `data/`.
