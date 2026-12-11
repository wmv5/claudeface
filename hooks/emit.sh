#!/bin/sh
# Forwards a Claude Code hook event to Claudeface. Only active inside sessions
# Claudeface started (HUB_SID is set); always exits 0 so it never blocks Claude.
if [ -z "$HUB_SID" ]; then
  cat >/dev/null
  exit 0
fi
HOOKS=$(dirname "$0")
# The current token comes from the running Claudeface, not the environment: Claude Code's
# background sessions keep the environment of whichever Claudeface run started them.
token=$(sed -n 's/.*"token":"\([a-f0-9]*\)".*/\1/p' "$HOOKS/../data/hub-live.json" 2>/dev/null)
[ -n "$token" ] || { cat >/dev/null; exit 0; }
# The processes above this hook, so Claudeface can tell which tab's Claude sent it.
p1=$PPID; p2=$(ps -o ppid= -p "$p1" 2>/dev/null | tr -d ' '); p3=$(ps -o ppid= -p "${p2:-1}" 2>/dev/null | tr -d ' ')
tmp=$(mktemp -t claudehub 2>/dev/null) || { cat >/dev/null; exit 0; }
cat > "$tmp"
NODE=$(command -v node 2>/dev/null || echo /usr/local/bin/node)
curl -s -m 2 -X POST -H 'Content-Type: application/json' --data-binary @"$tmp" \
  "http://127.0.0.1:${HUB_PORT:-4777}/hook/$1?sid=$HUB_SID&token=$token&pids=$p1,$p2,$p3" >/dev/null 2>&1
case "$1" in
  PreToolUse|PostToolUse|PostToolUseFailure)
    # Claude in Chrome activity also feeds the hub's live browser view.
    if grep -q '"tool_name": *"mcp__claude-in-chrome__' "$tmp" 2>/dev/null; then
      "$NODE" "$HOOKS/chrome-view.js" "$1" < "$tmp" >/dev/null 2>&1
    fi
    ;;
esac
case "$1" in
  Stop|SubagentStop|PostToolUse|SessionStart)
    # Recount token usage for the usage meter, in the background.
    tpath=$(sed -n 's/^{"session_id":"[^"]*","transcript_path":"\([^"]*\)".*/\1/p' "$tmp" | head -1)
    if [ -n "$tpath" ]; then
      "$NODE" "$HOOKS/usage.js" "$1" "$tpath" >/dev/null 2>&1 &
    fi
    ;;
esac
rm -f "$tmp"
exit 0
