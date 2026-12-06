#!/bin/sh
# Rebuilds vendor/three/three.module.min.js (three.js, MIT) as one minified ES module.
#   sh scripts/vendor/build-three.sh [version]
set -e
v=${1:-0.187.0}
tmp=$(mktemp -d)
(cd "$tmp" && npm pack "three@$v" >/dev/null && tar xzf "three-$v.tgz" && npx --yes esbuild package/build/three.module.js --bundle --format=esm --minify --outfile=three.min.mjs)
cp "$tmp/three.min.mjs" vendor/three/three.module.min.js
cp "$tmp/package/LICENSE" vendor/three/LICENSE.txt
echo "three $v -> vendor/three"
