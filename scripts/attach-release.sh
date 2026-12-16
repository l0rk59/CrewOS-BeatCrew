#!/usr/bin/env bash
# Adds a file to the release of a BeatCrew tag (beatcrew-v1.0.0), creating
# the release when the other build hasn't yet.
#
# Usage: attach-release.sh <tag> <version from package.json> <file>
set -euo pipefail

tag="$1"
version="$2"
file="$3"

if [ "${tag#beatcrew-v}" != "$version" ]; then
  echo "::error::The tag ($tag) and the app version ($version) differ."
  exit 1
fi

for attempt in 1 2 3 4 5; do
  if gh release view "$tag" > /dev/null 2>&1; then
    break
  fi
  # the APK and the Windows build may create it at the same moment
  if gh release create "$tag" --title "BeatCrew $version" --notes "BeatCrew $version : APK Android et application Windows (installeur et version portable)."; then
    break
  fi
  sleep $((attempt * 5))
done

gh release upload "$tag" "$file" --clobber
