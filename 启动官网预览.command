#!/bin/zsh
set -eu
cd "${0:A:h}/packages/v2"
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export RADAR_V2_PORT=4386
url="http://127.0.0.1:$RADAR_V2_PORT/site/cat.html"

radar_preview_ready() {
  /usr/bin/curl --noproxy '*' -fsS --max-time 1 "$url" 2>/dev/null | /usr/bin/grep -q "Meme 雷达 · 群聊小助手"
}

if radar_preview_ready; then
  /usr/bin/open "$url"
  exit 0
fi

echo "仅启动本机内存演示。停止服务请按 Control+C。"
bun --no-env-file server.js --demo &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT
for attempt in {1..50}; do
  kill -0 "$server_pid" 2>/dev/null || { echo "服务启动失败。请检查 Bun 和本机端口 4386。"; exit 1; }
  if radar_preview_ready; then
    echo "$url"
    /usr/bin/open "$url"
    wait "$server_pid"
    exit 0
  fi
  sleep 0.2
done
echo "官网服务未就绪，请检查本机端口 4386。"
exit 1
