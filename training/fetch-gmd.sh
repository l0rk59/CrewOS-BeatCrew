#!/usr/bin/env bash
# Downloads the Groove MIDI Dataset (MIDI only, 3.3 MB) and checks it.
# Usage: bash training/fetch-gmd.sh <empty directory>
set -euo pipefail
dir="${1:?usage: fetch-gmd.sh <directory>}"
mkdir -p "$dir"
cd "$dir"
url="https://storage.googleapis.com/magentadata/datasets/groove/groove-v1.0.0-midionly.zip"
sum="651cbc524ffb891be1a3e46d89dc82a1cecb09a57c748c7b45b844c4841dcc1e"
curl -fsSL -o groove.zip "$url"
echo "$sum  groove.zip" | sha256sum -c -
unzip -q -o groove.zip
echo "OK: $(find groove -name '*.mid' | wc -l) fichiers MIDI dans $dir/groove"
echo "Entraîner : node training/train-grooves.mjs $dir/groove src/agents/trained/grooves.json"
