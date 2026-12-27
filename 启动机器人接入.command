#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="$HOME/.bun/bin:$PATH"

radar_ready() {
  curl -fsS --max-time 2 -o /dev/null http://127.0.0.1:3765/state 2>/dev/null &&
    curl -fsS --max-time 2 http://127.0.0.1:3766/ 2>/dev/null | grep -q 'Meme 雷达 · 统一工作台'
}

if radar_ready; then
  open http://127.0.0.1:3766/
  exit
fi
RADAR_WEB_TOAST="${RADAR_WEB_TOAST:-1}" bun run telegram &
service_pid=$!
trap 'kill "$service_pid" 2>/dev/null' EXIT
for attempt in {1..30}; do
  if radar_ready; then
    open http://127.0.0.1:3766/
    break
  fi
  if curl -fsS --max-time 2 -o /dev/null http://127.0.0.1:3766/feed 2>/dev/null &&
    ! curl -fsS --max-time 2 -o /dev/null http://127.0.0.1:3766/desk/app.js 2>/dev/null; then
    echo '当前是旧版行情面板。请保留 3765 接收器，只切换独立运行的行情进程。'
    open http://127.0.0.1:3766/radar
    break
  fi
  sleep 0.3
done
wait "$service_pid"
