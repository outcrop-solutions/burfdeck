#!/bin/sh
# Makes a release of burfdeck: `pnpm release <version> [--publish] [--no-apk]` (issues 63 and 233).
#
# 1. Builds the phone app, the burfdeck remote, as an APK with <version> as its version, signed
#    with the release key (scripts/android.sh, which says how the key is handed in), and writes its
#    SHA-256 checksum beside it. It comes first because it is the quicker build, and the one that
#    stops at once when the key is not set, before the AppImage has cost anything.
# 2. Builds the AppImage, with <version> as its version. The version is handed to electron-builder
#    for this build only, rather than written into package.json, so a release needs no commit.
# 3. Proves that very file on a clean Ubuntu in Docker, with only nvim installed: nvim must start
#    in the editor panel's terminal and answer (scripts/prove-appimage.sh).
# 4. Writes its SHA-256 checksum beside it, for a person who downloads it to check.
# 5. With --publish only: makes the GitHub release v<version>, on the commit at the tip of main,
#    with the AppImage, the APK and their checksums attached. Without --publish, nothing leaves
#    the machine.
#
# Without the release key, the APK is not built and the release stops, saying what to set: an
# unsigned APK installs on no phone, and one signed with Android's debug key would stop every
# later, properly signed one from installing over it. To build only the AppImage, say so with
# --no-apk. A published release always carries the phone app, so --publish refuses --no-apk.
#
# Before publishing, it refuses uncommitted changes, a commit that is not the tip of main on
# GitHub, and a version that has a release already: a release must be exactly what main holds,
# made once. The checks run before the build, so a refusal costs nothing.
#
# Releases are published only in the public repository, outcrop-solutions/burfdeck, so it also
# refuses a repository that is not public. burfdeck is built in the private burfdeck-dev, and each
# release reaches the public repository as one commit made by `pnpm promote` (scripts/promote.sh,
# which says why); this script then runs there. In burfdeck-dev, `pnpm release <version>` without
# --publish still builds and proves an AppImage, for trying one before promoting.
#
# The same script runs in CI (.github/workflows/appimage.yml), so building by hand and in CI
# cannot drift apart. Needs Docker; for the APK a JDK, the Android SDK and the release key; and for
# --publish the GitHub CLI (gh), signed in.
set -eu
cd "$(dirname "$0")/.."

usage() {
  echo "Usage: pnpm release <version> [--publish] [--no-apk]   (a version such as 0.1.0 or 0.2.0-beta.1)" >&2
  exit 2
}
version=""
publish=no
apk=yes
for arg in "$@"; do
  case "$arg" in
    --publish) publish=yes ;;
    --no-apk) apk=no ;;
    -*) usage ;;
    *) [ -z "$version" ] && version="$arg" || usage ;;
  esac
done
[ -n "$version" ] || usage
# The version must be one electron-builder and app launchers accept: three numbers, and perhaps a
# label after a dash. A leading v is the tag's, not the version's.
echo "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$' || {
  echo "\"$version\" is not a version such as 0.1.0 or 0.2.0-beta.1." >&2
  exit 2
}
tag="v$version"
commit="$(git rev-parse HEAD)"
if [ "$publish" = yes ] && [ "$apk" = no ]; then
  echo "A published release carries the phone app too, so --publish cannot be given with --no-apk." >&2
  exit 2
fi

if [ "$publish" = yes ]; then
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "There are uncommitted changes; a release is made only from what is committed." >&2
    exit 1
  fi
  visibility="$(gh repo view "$(git remote get-url origin)" --json visibility -q .visibility)"
  if [ "$visibility" != PUBLIC ]; then
    echo "This repository is $visibility. Releases are published only from the public outcrop-solutions/burfdeck: promote to it first (pnpm promote $version), then release there." >&2
    exit 1
  fi
  main="$(git ls-remote origin refs/heads/main | cut -f1)"
  if [ "$commit" != "$main" ]; then
    echo "This commit ($commit) is not the tip of main on GitHub ($main): check out main and pull first." >&2
    exit 1
  fi
  if gh release view "$tag" >/dev/null 2>&1; then
    echo "There is already a release $tag." >&2
    exit 1
  fi
fi

files=""
if [ "$apk" = yes ]; then
  sh scripts/android.sh release "$version"
  apkfile="apps/android/app/build/release/burfdeck-remote-$version.apk"
  files="$apkfile $apkfile.sha256"
fi

pnpm exec tsc -b
pnpm --filter @burfdeck/desktop package "-c.extraMetadata.version=$version"
file="apps/desktop/dist/release/burfdeck-$version.AppImage"
BURFDECK_APPIMAGE="$file" sh scripts/prove-appimage.sh
(cd "$(dirname "$file")" && sha256sum "$(basename "$file")" > "$(basename "$file").sha256")
echo "Built and proved: $file"
[ -z "$files" ] || echo "Built and signed: $apkfile"

if [ "$publish" = yes ]; then
  # $files is two paths with no spaces in them (the repository's own folders and the version), so
  # it is split on purpose.
  # shellcheck disable=SC2086
  gh release create "$tag" "$file" "$file.sha256" $files --target "$commit" --title "burfdeck $version" --generate-notes
fi
