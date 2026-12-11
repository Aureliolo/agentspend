# Delete the PID files a previous Yaci run left under the given home.
# yaci-cli kills every PID it finds there on start, and a cached or reused home
# holds PIDs that now belong to unrelated processes, such as the readiness probe.
# Usage: sh clear-stale-pids.sh [yaci-home]   (default: $HOME/.yaci-cli)
home="${1:-$HOME/.yaci-cli}"
[ -d "$home" ] || exit 0
find "$home" -type d -name pids -exec find {} -type f -name '*.pid' -delete \;
