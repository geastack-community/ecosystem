#!/usr/bin/env bash
# Launches the built app and checks that it started a WebKit content process,
# which only happens when a WKWebView was created. No screen-recording
# permission is needed, unlike a screenshot.
set -u
mkdir -p artifacts

app=$(find dist -maxdepth 4 -name '*.app' -type d | head -1)
if [ -z "$app" ]; then
  echo "FAILED: no .app under dist/"
  find dist -maxdepth 3 | head -50
  exit 1
fi
exe=$(find "$app/Contents/MacOS" -type f | head -1)
echo "app: $app"
echo "executable: $exe"

count() { pgrep -f "com.apple.WebKit.WebContent" | wc -l | tr -d ' '; }
before=$(count)
node ../webview-bridge-server.mjs > artifacts/bridge-server.log 2>&1 &
server_pid=$!
cleanup() {
  pkill -f "$exe" 2>/dev/null || true
  kill "$server_pid" 2>/dev/null || true
}
trap cleanup EXIT

server_ready=0
for _ in $(seq 1 40); do
  if curl --silent --fail http://127.0.0.1:43127/result >/dev/null && curl --silent --fail http://127.0.0.1:43128/untrusted >/dev/null; then server_ready=1; break; fi
  sleep 0.25
done
if [ "$server_ready" -ne 1 ]; then
  echo "FAILED: loopback bridge test server did not start"
  cat artifacts/bridge-server.log
  exit 1
fi

open -n "$app"
sleep 15
log show --last 2m --style compact --predicate 'eventMessage CONTAINS "[GeaWebView]"' > artifacts/webview.log 2>&1 || true
cat artifacts/webview.log

fail=0
view_count=$(grep -c '\[GeaWebView\] create parentBounds=' artifacts/webview.log || true)
echo "WKWebView instances created: $view_count"
if [ "$view_count" -lt 2 ]; then
  echo "FAILED: expected two independent WKWebView instances"
  fail=1
fi
if ! pgrep -f "$exe" > /dev/null; then
  echo "FAILED: the app is not running (it exited or never started)"
  fail=1
fi

after=$(count)
echo "WebKit WebContent processes: before=$before after=$after"
ps aux | grep -i -E "WebKit|$(basename "$exe")" | grep -v grep > artifacts/processes.txt || true
cat artifacts/processes.txt
screencapture -x artifacts/screen.png 2> artifacts/screencapture.err || true

bridge_result=""
for _ in $(seq 1 30); do
  bridge_result=$(curl --silent --fail http://127.0.0.1:43127/result || true)
  case "$bridge_result" in *'"status":"passed"'*) break ;; *'"status":"failed"'*) break ;; esac
  sleep 0.5
done
echo "Bridge result: $bridge_result"
if ! printf '%s' "$bridge_result" | grep -q '"status":"passed"'; then
  echo "FAILED: JavaScript/native bridge round trip did not complete successfully"
  fail=1
fi

if [ "$after" -le "$before" ]; then
  echo "FAILED: the app did not start a WebKit content process, so no WKWebView was created"
  fail=1
fi

if [ -s artifacts/screen.png ]; then
  if ! swift scripts/verify-screen.swift artifacts/screen.png; then
    echo "FAILED: the captured screen does not contain the expected red WebView page"
    fail=1
  fi
else
  echo "FAILED: no screen capture was produced"
  fail=1
fi

[ "$fail" -eq 0 ] && echo "OK: a WKWebView rendered the test page and completed the JavaScript/native round trip."
exit $fail
