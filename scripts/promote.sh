#!/bin/sh
# Copies burfdeck-dev's main to the public repository as one new commit, for a release:
# `pnpm promote <version> [--push]` (issue 196).
#
# Why one commit per release, and not the history: burfdeck is built in a private repository,
# outcrop-solutions/burfdeck-dev, whose history holds things that were never ours to publish
# (pictures since replaced, and the names of other projects). Cleaning that history would not be
# enough, because GitHub keeps every pull request's own copy of its commits. So the public
# repository, outcrop-solutions/burfdeck, never receives the history at all: each release adds
# one commit to its main whose files are exactly burfdeck-dev's main at that moment, less the
# few files listed in DEV_ONLY below. The public history reads 0.2.0, 0.3.0, and so on.
#
# Without --push, nothing leaves the machine. It checks the files, makes the commit locally,
# keeps it as refs/burfdeck-public/v<version>, and shows what changed since the last release.
# Look at it, then run the same command with --push, which pushes that very commit, refusing if
# main has moved since, so what reaches the public is what was looked at.
#
# It refuses:
# - uncommitted changes, or a commit that is not the tip of burfdeck-dev's main on GitHub;
# - a remote called origin that is not private, which is what an old clone looks like if it was
#   made before the rename and never pointed at burfdeck-dev (its origin would now name the
#   public repository);
# - a target that is not public, or that already has the tag v<version>;
# - any file whose name or text matches a line of scripts/publish-forbidden.txt (the names of
#   other projects, and of the pictures that were replaced), any file whose name matches one of its
#   `name:` lines (a signing key, such as the phone app's release keystore), or any file in which
#   gitleaks finds a secret;
# - an author email that is not a GitHub noreply address, so no personal address is published.
#   Set one with `git config burfdeck.publicEmail <id+name@users.noreply.github.com>`.
#
# After --push, the public repository's own checks run on the new commit, and its AppImage is
# built. The release itself is made there, from the same scripts/release.sh as always: "Run
# workflow" on its appimage workflow, or `pnpm release <version> --publish` in a clone of it.
#
# Needs git, gh (signed in), gitleaks and tar. BURFDECK_PUBLIC names another target, such as a
# local bare repository to try this on; a local folder skips the "is it public" check.
set -eu
cd "$(dirname "$0")/.."

PUBLIC="${BURFDECK_PUBLIC:-git@github.com:outcrop-solutions/burfdeck.git}"
# Files that stay in burfdeck-dev. Keep this list short: every file left out makes the public copy
# differ from the one people work in, and a patch made against one harder to apply to the other.
DEV_ONLY="scripts/publish-forbidden.txt"

refuse() {
  echo "$1" >&2
  exit 1
}
usage() {
  echo "Usage: pnpm promote <version> [--push]   (a version such as 0.2.0)" >&2
  exit 2
}
version=""
push=no
for arg in "$@"; do
  case "$arg" in
    --push) push=yes ;;
    -*) usage ;;
    *) [ -z "$version" ] && version="$arg" || usage ;;
  esac
done
[ -n "$version" ] || usage
echo "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$' || refuse "\"$version\" is not a version such as 0.2.0."
tag="v$version"
kept="refs/burfdeck-public/$tag"

# Where the files come from: the tip of burfdeck-dev's main, exactly.
[ -z "$(git status --porcelain --untracked-files=no)" ] || refuse "There are uncommitted changes; only what is committed is promoted."
commit="$(git rev-parse HEAD)"
main="$(git ls-remote origin refs/heads/main | cut -f1)"
[ "$commit" = "$main" ] || refuse "This commit ($commit) is not the tip of main on GitHub ($main): check out main and pull first."
origin_visibility="$(gh repo view "$(git remote get-url origin)" --json visibility -q .visibility)" || refuse "Could not ask GitHub about origin."
[ "$origin_visibility" = PRIVATE ] || refuse "origin is $origin_visibility, not the private burfdeck-dev. Point it there first: git remote set-url origin git@github.com:outcrop-solutions/burfdeck-dev.git"

# Where they go.
if [ ! -d "$PUBLIC" ]; then
  public_visibility="$(gh repo view "$PUBLIC" --json visibility -q .visibility)" || refuse "Could not find $PUBLIC on GitHub."
  [ "$public_visibility" = PUBLIC ] || refuse "$PUBLIC is $public_visibility, not public; nothing is promoted to it."
fi
[ -z "$(git ls-remote --tags "$PUBLIC" "refs/tags/$tag")" ] || refuse "$PUBLIC already has $tag."
parent="$(git ls-remote "$PUBLIC" refs/heads/main | cut -f1)"
if [ -n "$parent" ]; then
  git fetch --quiet "$PUBLIC" "+refs/heads/main:refs/burfdeck-public/main"
fi

# Who the commit is from: a noreply address, never a personal one.
email="$(git config burfdeck.publicEmail || git config user.email || true)"
case "$email" in
  *@users.noreply.github.com) ;;
  *) refuse "The commit would be published as \"$email\". Set a GitHub noreply address: git config burfdeck.publicEmail <id+name@users.noreply.github.com>" ;;
esac
name="$(git config user.name)"

# The files: main's, less DEV_ONLY, written as a tree through an index of its own, so the working
# folder and its index are never touched.
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
GIT_INDEX_FILE="$work/index" git read-tree "$commit"
# shellcheck disable=SC2086
GIT_INDEX_FILE="$work/index" git rm --cached --quiet --ignore-unmatch -- $DEV_ONLY
tree="$(GIT_INDEX_FILE="$work/index" git write-tree)"

# The checks, on exactly those files.
# Most lines are matched against both the files' names and their text. A line starting `name:` is
# matched against names only: a pattern for a key file's name, such as `\.jks$`, would otherwise
# also refuse every guide and ignore file that mentions one. A key file is binary, so its text is
# never searched anyway; its name is what gives it away.
patterns="$work/forbidden"
names="$work/forbidden-names"
grep -v -e '^#' -e '^[[:space:]]*$' -e '^name:' scripts/publish-forbidden.txt > "$patterns" || refuse "scripts/publish-forbidden.txt has no patterns."
sed -n 's/^name://p' scripts/publish-forbidden.txt > "$names"
found="$( { git ls-tree -r --name-only "$tree" | grep -i -E -f "$patterns" -f "$names"; git grep -I -i -n -E -f "$patterns" "$tree" -- | sed "s/^$tree://"; } || true)"
[ -z "$found" ] || refuse "These would be published, and match scripts/publish-forbidden.txt:
$found"
mkdir "$work/files"
git archive "$tree" | tar -x -C "$work/files"
gitleaks dir --no-banner --redact --log-level error "$work/files" >&2 || refuse "gitleaks found something that looks like a secret (above)."

# The commit.
short="$(git rev-parse --short "$commit")"
message="$work/message"
printf 'burfdeck %s\n\nThe files of burfdeck-dev main at %s.\n' "$version" "$short" > "$message"
export GIT_AUTHOR_NAME="$name" GIT_AUTHOR_EMAIL="$email" GIT_COMMITTER_NAME="$name" GIT_COMMITTER_EMAIL="$email"
if [ "$push" = no ]; then
  if [ -n "$parent" ]; then
    [ "$(git rev-parse "$parent^{tree}")" != "$tree" ] || refuse "Nothing has changed since the last release."
    public="$(git commit-tree "$tree" -p "$parent" -F "$message")"
    git diff --stat "$parent" "$public" | tail -n 40
  else
    public="$(git commit-tree "$tree" -F "$message")"
    echo "The first public commit: $(git ls-tree -r --name-only "$tree" | wc -l) files."
  fi
  git update-ref "$kept" "$public"
  echo
  echo "Made $public, kept as $kept. Nothing has been pushed."
  echo "Look at it: git show --stat $kept${parent:+, or git diff refs/burfdeck-public/main $kept}"
  echo "Then: pnpm promote $version --push"
else
  public="$(git rev-parse --verify --quiet "$kept")" || refuse "Run pnpm promote $version without --push first, and look at what it makes."
  [ "$(git rev-parse "$public^{tree}")" = "$tree" ] || refuse "main has changed since $kept was made. Run pnpm promote $version without --push again, and look at it again."
  [ "$(git rev-parse --verify --quiet "$public^" || true)" = "$parent" ] || refuse "The public main has moved since $kept was made. Run pnpm promote $version without --push again."
  git push "$PUBLIC" "$public:refs/heads/main"
  echo
  echo "Pushed burfdeck $version to $PUBLIC. Its checks and AppImage build now run there."
  echo "To publish the release once they pass: \"Run workflow\" on its appimage workflow with $version,"
  echo "or gh workflow run appimage.yml -R outcrop-solutions/burfdeck -f version=$version"
fi
