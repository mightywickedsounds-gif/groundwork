#!/bin/sh
# The whole trailer from scratch, in order (about two hours here: the software renderer is slow).
#   sh tools/trailer/make.sh [work dir]      ->  <work dir>/out/gridlock-trailer.mp4, -silent.mp4, sfx.wav
# Needs: node + playwright (Chromium), python3 with numpy, pillow and fonttools (+ brotli), ffmpeg, and Blender as a
# Python module (pip install bpy, Python 3.13) for the logo.
set -e
T=$(cd "$(dirname "$0")" && pwd); W=${1:-/tmp/gridlock-trailer}; mkdir -p "$W/font"
# the road-sign font as TTF (Blender and PIL can't read woff2)
for w in 800 900; do python3 -c "from fontTools.ttLib import TTFont; f = TTFont('$T/../../assets/fonts/overpass-$w.woff2'); f.flavor = None; f.save('$W/font/overpass-$w.ttf')"; done
# the showcase town (same seed = same town every time)
node "$T/town.cjs" "$W/town.json"
# the game's own sounds, rendered offline
node "$T/gamesfx.cjs" "$W/gsfx"
# the shots (each: load the town, warm up, film frame by frame)
node "$T/shots.cjs" "$W/town.json" "$W/clips" open draw grow reveal ring ichg downtown stadium jam jamview fix flowview storm nightwet fog parade cattle siren coins finale
# the 3D city-limit sign
python3 "$T/logo.py" "$W/font/overpass-900.ttf" "$W/logo" --samples 40
# cut, titles, grade, sound, encode
python3 "$T/edit.py" "$W/clips" "$W/logo" "$W/gsfx" "$W/font" "$W/out"
