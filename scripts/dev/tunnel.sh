#!/usr/bin/env bash
# Keeps the public URL alive: VPS 127.0.0.1:$PORT  ──SSH -R──▶  this machine 127.0.0.1:8787 (Glayr server).
# Caddy on the VPS serves the domain and proxies to that port (see docs/ARCH.md).
# Reads GLAYR_TUNNEL_SSH (user@host), GLAYR_TUNNEL_KEY (private key path) and optional GLAYR_TUNNEL_PORT from .env.
# Reconnects after any drop. If the VPS still holds the port from a dead connection, it frees it, but only when
# the holder is an sshd process (never anything else).
set -uo pipefail
cd "$(dirname "$0")/../.."
val() { grep -E "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2- | sed -e 's/[[:space:]]*#.*$//' -e 's/[[:space:]]*$//'; }
SSH_TARGET="$(val GLAYR_TUNNEL_SSH)"
KEY="$(val GLAYR_TUNNEL_KEY)"
PORT="$(val GLAYR_TUNNEL_PORT)"; PORT="${PORT:-8830}"
LOCAL="127.0.0.1:${GLAYR_LOCAL_PORT:-8787}"
[ -n "$SSH_TARGET" ] && [ -n "$KEY" ] || { echo "set GLAYR_TUNNEL_SSH and GLAYR_TUNNEL_KEY in .env"; exit 1; }
KEY="${KEY/#\~/$HOME}"
SSH=(ssh -i "$KEY" -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3)
log() { echo "$(date -u +%T) $*"; }
pause() { node -e "setTimeout(()=>{},$1*1000)"; }

while true; do
  if ! "${SSH[@]}" "$SSH_TARGET" true 2>/dev/null; then
    log "VPS not reachable (internet down?), retrying in 15 s"; pause 15; continue
  fi
  # Free the port only if a stale sshd forward holds it.
  "${SSH[@]}" "$SSH_TARGET" "pid=\$(sudo ss -ltnpH 'sport = :$PORT' | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2);
    if [ -n \"\$pid\" ] && [ \"\$(ps -o comm= -p \$pid)\" = sshd ]; then sudo kill \$pid && echo freed-stale-port; fi" 2>/dev/null
  log "tunnel up: VPS 127.0.0.1:$PORT -> $LOCAL"
  "${SSH[@]}" -o ExitOnForwardFailure=yes -N -R "127.0.0.1:$PORT:$LOCAL" "$SSH_TARGET"
  log "tunnel dropped (exit $?), reconnecting in 5 s"; pause 5
done
