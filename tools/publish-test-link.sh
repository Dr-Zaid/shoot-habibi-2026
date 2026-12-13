#!/usr/bin/env bash
# Publishes the current build to the public test link:
#   https://dr-zaid.github.io/shoot-habibi-2026/
# It builds with the link's sub-path, pushes the built files to the gh-pages branch,
# then rebuilds the local version so `npm run preview` keeps working.
# Zaid approved this link and its updates on 2026-12-12. It publishes nothing else.
set -euo pipefail
cd "$(dirname "$0")/.."

REPO_URL=$(git remote get-url origin)
SHA=$(git rev-parse --short HEAD)
DIRTY=""
if [ -n "$(git status --porcelain)" ]; then DIRTY=" (with uncommitted changes)"; fi

BASE_PATH=/shoot-habibi-2026/ npx vite build
# the built game must start before it is published (a cycle between built chunks once left the page black)
node tools/check-dist.mjs --base /shoot-habibi-2026/ || { echo "NOT PUBLISHED: the built game does not start"; npx vite build >/dev/null; exit 1; }

TMP=$(mktemp -d)
cp -R dist/. "$TMP"/
touch "$TMP/.nojekyll"
git -C "$TMP" init -q -b gh-pages
git -C "$TMP" config user.name "$(git config user.name)"
git -C "$TMP" config user.email "$(git config user.email)"
git -C "$TMP" add -A
git -C "$TMP" commit -q -m "Test build from ${SHA}${DIRTY}"
GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=15" git -C "$TMP" push -q --force "$REPO_URL" gh-pages

npx vite build >/dev/null
echo "Published test build from ${SHA}${DIRTY}: https://dr-zaid.github.io/shoot-habibi-2026/"
# and the live link must start too, once GitHub serves the new files (it can take a minute)
for i in 1 2 3 4 5 6; do
  sleep 20
  if node tools/check-test-link.mjs >/dev/null 2>&1; then echo "Live link checked: it starts and pairs a phone"; exit 0; fi
done
echo "WARNING: the live link did not pass tools/check-test-link.mjs within 2 minutes: look at it now"
exit 1
