# Exit 0 when Yaci DevKit is installed and runs on this platform.
# Otherwise print the reason on stdout and exit 1.
# Yaci DevKit runs on Linux x64 and macOS arm64 only. Its npm package installs
# on other platforms but cannot start there.
os="$(uname -s)"
arch="$(uname -m)"
case "$os/$arch" in
  Linux/x86_64 | Darwin/arm64) ;;
  *)
    echo "Yaci DevKit does not run on $os $arch. It supports Linux x64 and macOS arm64."
    exit 1
    ;;
esac
if ! command -v yaci-devkit >/dev/null 2>&1; then
  echo "yaci-devkit is not installed. Install it with: npm install -g @bloxbean/yaci-devkit"
  exit 1
fi
