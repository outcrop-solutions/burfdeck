#!/bin/sh
# Builds and tests the burfdeck remote, the Android app in apps/android (issue 232).
#
#   pnpm android        builds the debug APK, into apps/android/app/build/outputs/apk/debug/
#   pnpm test:android   runs the app's unit tests on this computer, with no phone; part of
#                       `pnpm check`
#   pnpm android:screens
#                       draws each of the app's screens, light and dark, and its launcher icon
#                       cut to the shapes phones use, to pictures in apps/android/app/build/screens/,
#                       to compare with the approved boards
#   sh scripts/android.sh release <version>
#                       builds the release APK, signed with the release key, as
#                       apps/android/app/build/release/burfdeck-remote-<version>.apk, with its
#                       SHA-256 checksum beside it. Run by `pnpm release` (scripts/release.sh,
#                       issue 233), not on its own
#
# All need a JDK (17 or newer) and the Android SDK. The SDK is found through ANDROID_HOME, or
# ANDROID_SDK_ROOT, or in ~/Android/Sdk, where Android Studio puts it. It is handed to Gradle through
# ANDROID_HOME rather than written into apps/android/local.properties, a file that holds one
# computer's path and must never be committed.
#
# The tests are skipped, with a note, on a computer without the SDK or a JDK, so `pnpm check`
# still runs for someone working only on burfdeck itself. Building the APK is not skipped: asked
# for, it fails and says what is missing.
set -eu
cd "$(dirname "$0")/.."

mode="${1:-}"
case "$mode" in
  apk | test | screens) ;;
  release)
    version="${2:-}"
    [ -n "$version" ] || {
      echo "Usage: sh scripts/android.sh release <version>" >&2
      exit 2
    }
    ;;
  *)
    echo "Usage: sh scripts/android.sh apk|test|screens|release <version>   (pnpm android, pnpm test:android, pnpm android:screens, pnpm release)" >&2
    exit 2
    ;;
esac

sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/Sdk}}"
missing=""
[ -d "$sdk/platforms" ] || missing="Android SDK (set ANDROID_HOME, or install it in ~/Android/Sdk)"
if [ -z "$missing" ] && ! command -v java >/dev/null 2>&1 && [ -z "${JAVA_HOME:-}" ]; then
  missing="JDK (java)"
fi
if [ -n "$missing" ]; then
  if [ "$mode" = test ] || [ "$mode" = screens ]; then
    echo "Skipping the Android app's tests: this computer has no $missing."
    exit 0
  fi
  echo "Cannot build the Android app: this computer has no $missing." >&2
  exit 1
fi
export ANDROID_HOME="$sdk"

# A release is signed with the release key, or not made at all. Without the key, Gradle would leave
# the APK unsigned, and the obvious way round that, Android's debug key, would be worse: a phone
# that installed a debug-signed copy refuses every properly signed update over it. So the key is
# asked for here, before anything is built, by the names Gradle reads
# (apps/android/app/build.gradle.kts).
if [ "$mode" = release ]; then
  if [ -z "${BURFDECK_ANDROID_KEYSTORE:-}" ] || [ -z "${BURFDECK_ANDROID_KEYSTORE_PASSWORD:-}" ]; then
    cat >&2 <<EOF
Cannot sign the phone app's release: the release key is not set. Set
  BURFDECK_ANDROID_KEYSTORE           the keystore file's full path, outside the repository
  BURFDECK_ANDROID_KEYSTORE_PASSWORD  its password
and, only if they differ from these defaults,
  BURFDECK_ANDROID_KEY_ALIAS          the key's alias (burfdeck)
  BURFDECK_ANDROID_KEY_PASSWORD       the key's password (the keystore's)
docs/remote.md, "Installing the app", says how the key is made. To build only the AppImage,
run pnpm release <version> --no-apk.
EOF
    exit 1
  fi
  # A full path only: pnpm and these scripts each change folder before Gradle reads it, so a
  # relative path would be looked for somewhere other than where it was typed.
  case "$BURFDECK_ANDROID_KEYSTORE" in
    /*) ;;
    *)
      echo "BURFDECK_ANDROID_KEYSTORE must be a full path, starting with / ($BURFDECK_ANDROID_KEYSTORE)." >&2
      exit 1
      ;;
  esac
  [ -f "$BURFDECK_ANDROID_KEYSTORE" ] || {
    echo "Cannot sign the phone app's release: there is no keystore at BURFDECK_ANDROID_KEYSTORE ($BURFDECK_ANDROID_KEYSTORE)." >&2
    exit 1
  }
fi

cd apps/android
if [ "$mode" = apk ]; then
  ./gradlew --quiet assembleDebug
  echo "Built apps/android/app/build/outputs/apk/debug/app-debug.apk"
elif [ "$mode" = screens ]; then
  rm -rf app/build/screens
  # --rerun: the pictures are the point, so the run is never skipped as already done.
  ./gradlew --quiet testDebugUnitTest --tests '*ScreenPictures*' --tests '*LauncherIconTest*' --rerun -PburfdeckScreens="$(pwd)/app/build/screens"
  echo "Drew the screens into apps/android/app/build/screens/."
elif [ "$mode" = release ]; then
  rm -rf app/build/release app/build/outputs/apk/release
  ./gradlew --quiet assembleRelease -PburfdeckVersion="$version"
  built=app/build/outputs/apk/release/app-release.apk
  [ -f "$built" ] || {
    echo "Gradle made no signed APK ($built)." >&2
    exit 1
  }
  # Check the signature with Android's own tool before calling it a release: the APK must verify,
  # and must not carry the debug certificate, whatever Gradle was told.
  apksigner="$(find "$ANDROID_HOME/build-tools" -name apksigner -type f | sort -V | tail -n 1)"
  [ -n "$apksigner" ] || {
    echo "Cannot check the APK's signature: the Android SDK has no build-tools with apksigner." >&2
    exit 1
  }
  certs="$("$apksigner" verify --print-certs "$built")" || {
    echo "The release APK does not verify (apksigner verify $built)." >&2
    exit 1
  }
  if echo "$certs" | grep -q "CN=Android Debug"; then
    echo "The release APK is signed with Android's debug key, not the release key; it is not a release." >&2
    exit 1
  fi
  mkdir -p app/build/release
  file="burfdeck-remote-$version.apk"
  cp "$built" "app/build/release/$file"
  (cd app/build/release && sha256sum "$file" > "$file.sha256")
  echo "Built and signed apps/android/app/build/release/$file"
  echo "$certs" | grep "certificate DN" || true
else
  ./gradlew --quiet testDebugUnitTest
  echo "The Android app's unit tests passed (apps/android/app/build/reports/tests/testDebugUnitTest/)."
fi
