#!/bin/zsh -f
set -eu
umask 077
cd "${0:A:h}"
data="$HOME/Library/Application Support/MemeRadar-V2"
url=http://127.0.0.1:4261
label=local.meme-radar.v2
if [[ ! -f "$data/current" ]]; then
  echo "本目录尚未安装 V2 正式版。请先按 docs/本机V2发布.md 安装。"
  exit 1
fi
revision=$(<"$data/current")
[[ "$revision" =~ '^[0-9a-f]{40}$' ]] || { echo 'V2 版本号异常'; exit 1; }
release="$data/releases/$revision"
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
radar_v2_ready() {
  /usr/bin/curl --noproxy '*' -fsS --max-time 2 "$url/api/v2/config" 2>/dev/null |
    /usr/bin/grep -Fq "\"demo\":false,\"localProduction\":true,\"release\":\"$revision\""
}
case "${1:-}" in
  --serve)
    cd "$release/packages/v2"
    exec /usr/bin/env -i HOME="$HOME" PATH="$PATH" RADAR_V2_PORT=4261 RADAR_V2_ORIGIN="$url" \
      RADAR_V2_DB="$data/radar.sqlite" RADAR_V2_LOCAL_RELEASE="$revision" \
      RADAR_V2_MARKET=1 RADAR_V2_EXTENSION="$(<"$data/extension-origin")" bun --no-env-file server.js
    ;;
  --stop)
    /bin/launchctl bootout "gui/$UID" "$data/$label.plist"
    exit 0
    ;;
  --start|"") ;;
  *) exit 2 ;;
esac
if ! radar_v2_ready; then
  if /usr/bin/nc -z 127.0.0.1 4261 2>/dev/null; then
    echo "4261 已被其他服务占用，未切换。"
    exit 1
  fi
  plist="$data/$label.plist"
  [[ -x "$release/start.command" ]] || { echo "缺少所选版本的本机启动脚本"; exit 1; }
  if ! /bin/launchctl print "gui/$UID/$label" >/dev/null 2>&1; then
    /usr/bin/plutil -create xml1 "$plist"
    /usr/bin/plutil -insert Label -string "$label" "$plist"
    /usr/bin/plutil -insert ProgramArguments -json '[]' "$plist"
    /usr/bin/plutil -insert ProgramArguments.0 -string "$release/start.command" "$plist"
    /usr/bin/plutil -insert ProgramArguments.1 -string "--serve" "$plist"
    /usr/bin/plutil -insert RunAtLoad -bool true "$plist"
    /usr/bin/plutil -insert StandardOutPath -string "$data/service.log" "$plist"
    /usr/bin/plutil -insert StandardErrorPath -string "$data/service.log" "$plist"
    /bin/launchctl bootstrap "gui/$UID" "$plist"
  else
    /bin/launchctl kickstart "gui/$UID/$label"
  fi
  for attempt in {1..60}; do
    if radar_v2_ready; then break; fi
    sleep 0.25
  done
fi
radar_v2_ready || { echo "V2 未就绪，请查看 $data/service.log"; exit 1; }
echo "本机 V2 已就绪  $url/"
if [[ "${1:-}" != --start ]]; then /usr/bin/open "$url/"; fi
