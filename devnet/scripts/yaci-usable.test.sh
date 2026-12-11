# Checks yaci-usable.sh against a stubbed uname and yaci-devkit.
set -eu
here="$(cd "$(dirname "$0")" && pwd)"
tmp="$(mktemp -d)"
sh_bin="$(command -v sh)"
trap 'rm -rf "$tmp"' EXIT
printf '#!/bin/sh\nexit 0\n' >"$tmp/yaci-devkit"
chmod +x "$tmp/yaci-devkit"

stub_uname() {
  printf '#!/bin/sh\nif [ "$1" = "-s" ]; then echo %s; else echo %s; fi\n' "$1" "$2" >"$tmp/uname"
  chmod +x "$tmp/uname"
}

expect() {
  want="$1"
  PATH="$tmp" "$sh_bin" "$here/yaci-usable.sh" >/dev/null && got=0 || got=$?
  [ "$got" -eq "$want" ] || { echo "FAIL: $2 (exit $got, wanted $want)"; exit 1; }
}

stub_uname Linux x86_64;   expect 0 "linux x64 with yaci"
stub_uname Darwin arm64;   expect 0 "macos arm64 with yaci"
stub_uname MINGW64_NT-10.0 x86_64; expect 1 "windows with yaci installed"
stub_uname Linux aarch64;  expect 1 "linux arm64 with yaci installed"
rm "$tmp/yaci-devkit"
stub_uname Linux x86_64;   expect 1 "supported platform without yaci"
echo "yaci-usable: ok"
