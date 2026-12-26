#!/usr/bin/env bash
# Runs every test: unit tests, i18n check, all Playwright flows against the mock cloud, sync + onboarding against the real
# WordPress cloud (if it answers on :8080), performance and the visual passes. Output → qa/results.txt
# Needs: `npm run build`, `npm run preview` (:4173), `npm run mock-cloud` (:8787) and the agents preview (:4175); for the real cloud also
#        `POS_CLOUD=http://127.0.0.1:8080 npx vite preview --port 4174 --strictPort`.
# Optional: OLD_DIST=<an older build, e.g. 1.2 from git e55c785 — see qa/scripts/upgrade-v1.mjs> runs the database upgrade test.
# Real cloud: bash ../cloud/qa/wp-env/setup.sh starts WordPress + the plugin on :8080 (SQLite, PHP built-in server).
# Run it SERIALLY on an otherwise idle machine — the wedge-scanner and sync steps are timing-sensitive under CPU load.
cd "$(dirname "$0")/../.." || exit 1
OUT=qa/results.txt
: > "$OUT"
run() { echo "===== $*" | tee -a "$OUT"; "$@" 2>&1 | grep -vE "^\s*$" | tee -a "$OUT"; }
run npm test --silent
run node scripts/i18n-check.mjs
for s in smoke flows-sell flows-products flows-shell flows-sync flows-onboarding first-time-cashier empty-states flows-types flows-reports flows-inventory flows-restaurant flows-services flows-quotes flows-kds-sync flows-demo-embed first-time-cashier-p2 flows-etims personas personas-r4 rough-edges perf; do
  run node qa/scripts/$s.mjs
done
LANG_UI=sw run node qa/scripts/first-time-cashier.mjs
# full simulated trading days: mini-mart, pharmacy, bar — 300 sales each, offline hour, returns, voids, stock take, Z
N=300 run node qa/scripts/trading-day.mjs
LANG_UI=sw run node qa/scripts/first-time-cashier-p2.mjs
if [ -n "$OLD_DIST" ]; then run node qa/scripts/upgrade-v1.mjs; else echo "===== upgrade-v1 skipped (set OLD_DIST)" | tee -a "$OUT"; fi
if curl -s -m 3 http://127.0.0.1:8080/wp-json/pentarch-pos/v1/public/ping | grep -q '"ok":true'; then
  # Each script starts with empty rate-limit counters on the test site: the limits use fixed hourly windows, so
  # several trials and logins from one address can trip them or not depending on the clock.
  fresh_limits() { php /home/claude/wptest/wpset.php sql 'DELETE FROM {p}rate_limits' >/dev/null 2>&1 || true; }
  fresh_limits; CLOUD=http://127.0.0.1:8080 BASE=http://localhost:4174/pos/ run node qa/scripts/flows-sync.mjs
  fresh_limits; CLOUD=http://127.0.0.1:8080 BASE=http://localhost:4174/pos/ run node qa/scripts/flows-onboarding.mjs
  # the plugin's own end-to-end tests against the same WordPress (set up with cloud/qa/wp-env/setup.sh)
  fresh_limits; run node ../cloud/qa/api-test.mjs
  fresh_limits; run node ../cloud/qa/admin-e2e.mjs
  run php ../cloud/qa/public-config-php-test.php
else
  echo "===== real cloud not running on :8080 — skipped" | tee -a "$OUT"
fi
run node qa/scripts/visual.mjs desk touch phone
LANG_UI=sw run node qa/scripts/visual.mjs desk phone
run node qa/scripts/visual-reports.mjs desk touch phone
LANG_UI=sw run node qa/scripts/visual-reports.mjs desk phone
run node qa/scripts/visual-inventory.mjs desk touch phone
LANG_UI=sw run node qa/scripts/visual-inventory.mjs desk phone
run node qa/scripts/visual-p2.mjs desk touch phone
LANG_UI=sw run node qa/scripts/visual-p2.mjs desk phone
# phone + 1366×768 polish audit (tap targets ≥ 34 px, nothing cut off); agent portal needs `npx vite preview --port 4175` in agents/
run node qa/scripts/polish-audit.mjs
LANG_UI=sw run node qa/scripts/polish-audit.mjs
echo "===== summary" | tee -a "$OUT"
echo "passed steps: $(grep -cE '✔|^  PASS ' "$OUT")   failed steps: $(grep -cE '✘|^  FAIL ' "$OUT")" | tee -a "$OUT"
