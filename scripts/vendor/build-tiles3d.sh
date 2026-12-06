#!/bin/sh
# Rebuilds vendor/tiles3d (three.js + 3d-tiles-renderer, used by the Google 3D view)
# as one ES module, so the app still needs no build step. Run from the repo root:
#   sh scripts/vendor/build-tiles3d.sh
set -e
tmp=$(mktemp -d)
cp scripts/vendor/tiles3d-entry.js "$tmp/entry.js"
(cd "$tmp" && npm init -y >/dev/null && npm i --silent three 3d-tiles-renderer esbuild)
(cd "$tmp" && npx esbuild entry.js --bundle --format=esm --minify --target=es2020,safari15 --legal-comments=none --outfile=tiles3d.mjs)
cp "$tmp/tiles3d.mjs" vendor/tiles3d/tiles3d.mjs
cp "$tmp/node_modules/three/examples/jsm/libs/draco/gltf/draco_decoder.wasm" "$tmp/node_modules/three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js" vendor/tiles3d/draco/
echo "three $(node -p "require('$tmp/node_modules/three/package.json').version"), 3d-tiles-renderer $(node -p "require('$tmp/node_modules/3d-tiles-renderer/package.json').version")"
rm -rf "$tmp"
