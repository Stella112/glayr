#!/usr/bin/env bash
# Demo step 2 (CLAUDE.md §10): glasses on → ARMED with 2 OKX demo orders → glasses off → OKX orders gone
# (checked directly against OKX) → glasses on → away report. Needs the server, Vite and the simulator running,
# and paired glasses. Wear status is the dev panel's SIMULATED SIGNAL (the simulator emits none).
set -euo pipefail
cd "$(dirname "$0")/../.."
S=http://127.0.0.1:8787
SIM=http://127.0.0.1:9898
J=(-H 'content-type: application/json')
wait_s() { node -e "setTimeout(()=>{}, $1 * 1000)"; }
screen() { curl -s "$S/dev/state" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const x=JSON.parse(s).screen;console.log("   glasses ["+x.screen+"] "+x.lines.join(" | "))})'; }
shot() { curl -s "$SIM/api/screenshot/glasses" -o "docs/screens/$1.png" && echo "   screenshot docs/screens/$1.png"; }

echo "1) Glasses ON (SIMULATED SIGNAL)"
curl -s "${J[@]}" -d '{"wearing":true}' "$S/dev/state" >/dev/null
wait_s 6
echo "2) Place 2 OKX demo orders"
curl -s "${J[@]}" -d '{}' "$S/dev/okx/demo-orders"; echo
node scripts/probe/okx-pending.mjs
echo "3) Arm"
curl -s "${J[@]}" -d '{}' "$S/dev/trade/arm"; echo
wait_s 1; screen; shot trade-armed
echo "4) Glasses OFF (SIMULATED SIGNAL) — waiting for the next presence ping"
curl -s "${J[@]}" -d '{"wearing":false}' "$S/dev/state" >/dev/null
wait_s 7; screen; shot trade-away
node scripts/probe/okx-pending.mjs
echo "5) Glasses back ON"
curl -s "${J[@]}" -d '{"wearing":true}' "$S/dev/state" >/dev/null
wait_s 7; screen; shot trade-away-report
