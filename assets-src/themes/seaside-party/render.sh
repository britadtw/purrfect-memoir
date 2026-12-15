#!/bin/sh
# Render the seaside-party SVG art to the JPGs the card uses (headless Chrome + macOS sips).
# Usage: sh assets-src/themes/seaside-party/render.sh
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
OUT="$ROOT/public/assets/themes/seaside-party"
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
mkdir -p "$OUT"

render() {
  name="$1"; w="$2"; h="$3"
  # Wrap the SVG in a zero-margin page so the screenshot is exactly the artwork
  cat > "$TMP/$name.html" <<EOF
<!doctype html><html><head><style>html,body{margin:0;padding:0;background:#FBF8F1}img{display:block}</style></head>
<body><img src="file://$HERE/$name.svg" width="$w" height="$h"></body></html>
EOF
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files \
    --force-device-scale-factor=1 --window-size="$w,$h" \
    --screenshot="$TMP/$name.png" "file://$TMP/$name.html" >/dev/null 2>&1
  sips -s format jpeg -s formatOptions 84 "$TMP/$name.png" --out "$OUT/$name.jpg" >/dev/null
  echo "rendered $OUT/$name.jpg"
}

render hero 1280 714
render seal 1280 1280
render gift 1280 1280
render vignette 1280 955
rm -rf "$TMP"
