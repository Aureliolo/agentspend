# Checks clear-stale-pids.sh removes PID files of live processes and keeps other files.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
sleep 30 &
live=$!
trap 'kill "$live" 2>/dev/null || true; rm -rf "$tmp"' EXIT
mkdir -p "$tmp/cluster/pids"
echo "$live" >"$tmp/cluster/pids/node.pid"
echo keep >"$tmp/cluster/pids/other.txt"
echo keep >"$tmp/node.pid"
sh "$here/clear-stale-pids.sh" "$tmp"
[ ! -e "$tmp/cluster/pids/node.pid" ] || { echo "FAIL: stale pid file kept"; exit 1; }
[ -e "$tmp/cluster/pids/other.txt" ] && [ -e "$tmp/node.pid" ] || { echo "FAIL: removed too much"; exit 1; }
sh "$here/clear-stale-pids.sh" "$tmp/missing"
