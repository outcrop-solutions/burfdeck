#!/bin/sh
# Checks the built AppImage on a clean Linux machine: `pnpm appimage:prove [image]`, after
# `pnpm appimage`. The machine is a fresh container (ubuntu:24.04 unless another image is named)
# with only nvim and the libraries any Linux desktop already has for Electron. In it, the
# AppImage proves its editor panel (`--prove-terminal`, apps/desktop/src/main.ts): it starts nvim
# in the terminal with no window on screen, types a command and reads nvim's answer off the
# terminal's screen. It prints the answer, and fails if nvim did not answer.
#
# Needs Docker. Debian and Ubuntu images only (it installs with apt).
#
# It checks the AppImage named in BURFDECK_APPIMAGE, if set: `pnpm release` names the one it has
# just built, since dist/release/ can still hold earlier versions. Otherwise, the first there.
set -eu
image="${1:-ubuntu:24.04}"
appimage="${BURFDECK_APPIMAGE:-$(ls apps/desktop/dist/release/burfdeck-*.AppImage 2>/dev/null | head -1)}"
if [ -z "$appimage" ] || [ ! -f "$appimage" ]; then
  echo "There is no AppImage in apps/desktop/dist/release/: run pnpm appimage first." >&2
  exit 1
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cp "$appimage" "$work/burfdeck.AppImage"
cat > "$work/inside.sh" <<'INSIDE'
set -eu
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null
apt-get install -y -qq neovim libnss3 libgbm1 libxshmfence1 >/dev/null 2>&1
# Two libraries were renamed in Ubuntu 24.04, so each is tried under both names.
for pair in "libgtk-3-0t64 libgtk-3-0" "libasound2t64 libasound2"; do
  set -- $pair
  apt-get install -y -qq "$1" >/dev/null 2>&1 || apt-get install -y -qq "$2" >/dev/null 2>&1
done
useradd -m author
cp /proof/burfdeck.AppImage /home/author/
chown author /home/author/burfdeck.AppImage
echo "$(. /etc/os-release; echo "$PRETTY_NAME"), glibc $(ldd --version | head -1 | grep -o '[0-9.]*$'), $(nvim --version | head -1)"
# A container has no FUSE, so the AppImage unpacks itself and runs, and no user namespaces, so
# Chromium's sandbox is off. The switches are the measurer's, for running with no display.
su author -c "cd /home/author && timeout 120 ./burfdeck.AppImage --appimage-extract-and-run --no-sandbox --ozone-platform=headless --ozone-override-screen-size=1920,1080 --disable-gpu --prove-terminal > run.log 2>&1" && status=0 || status=$?
grep -E '^(BURFDECK-PROOF|burfdeck:)' /home/author/run.log || tail -20 /home/author/run.log
exit "$status"
INSIDE
docker run --rm -v "$work:/proof:ro" "$image" sh /proof/inside.sh
