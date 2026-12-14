#!/usr/bin/env bash
set -euo pipefail

# A Pages build can finish before the deployment to the custom domain.
deployments="repos/${GITHUB_REPOSITORY:?}/deployments"
for attempt in {1..60}; do
  id=$(gh api "$deployments?environment=github-pages&sha=${GITHUB_SHA:?}&per_page=1" --jq '.[0].id // empty')
  state=pending
  if [[ -n "$id" ]]; then
    state=$(gh api "$deployments/$id/statuses?per_page=1" --jq '.[0].state // "pending"')
  fi
  echo "Pages $GITHUB_SHA ($attempt/60): $state"
  case "$state" in
    success) break ;;
    failure|error|inactive) echo "Deployment $id ended in $state" >&2; exit 1 ;;
  esac
  sleep 8
done
if [[ "$state" != success ]]; then
  echo "Timed out waiting for Pages deployment of $GITHUB_SHA" >&2
  exit 1
fi

# Published from the branch root with .nojekyll. Allow the CDN to catch up
# before exercising the public URLs, without testing a stale release.
for attempt in {1..12}; do
  stale=()
  for file in index.html builds/index.html 404.html assets/*.js assets/*.css assets/og-*.png partials/*/*.html; do
    url="https://www.stevennaviaux.com/${file%index.html}"
    if ! curl --fail --silent --show-error --max-time 12 "$url" | cmp -s "$file" -; then
      stale+=("$file")
    fi
  done
  if (( ${#stale[@]} == 0 )); then
    echo "Published documents, scripts, styles, social cards and partials match $GITHUB_SHA"
    exit 0
  fi
  echo "Published files missing or different ($attempt/12): ${stale[*]}" >&2
  sleep 5
done
exit 1
