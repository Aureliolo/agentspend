# Checks clear-stale-pids.sh removes the PID files under <home>/pids and nothing else.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/pids" "$tmp/other/pids"
echo 1 >"$tmp/other/pids/node.pid"
echo 1 >"$tmp/pids/node.pid"
echo 1 >"$tmp/pids/yaci-store.pid"
echo keep >"$tmp/pids/other.txt"
echo keep >"$tmp/yaci-cli.pid"
sh "$here/clear-stale-pids.sh" "$tmp"
[ ! -e "$tmp/pids/node.pid" ] && [ ! -e "$tmp/pids/yaci-store.pid" ] || { echo "FAIL: stale pid file kept"; exit 1; }
[ -e "$tmp/pids/other.txt" ] && [ -e "$tmp/yaci-cli.pid" ] && [ -e "$tmp/other/pids/node.pid" ] || { echo "FAIL: removed too much"; exit 1; }
sh "$here/clear-stale-pids.sh" "$tmp/missing"
