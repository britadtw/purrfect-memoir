#!/bin/sh
# Smaller copies of the theme pictures for the screen, about twice the size they are shown at.
# The JPG originals stay for link previews, posters and the offline file. Run after changing a picture (needs cwebp).
cd "$(dirname "$0")/../public/assets/themes" || exit 1
for jpg in */*.jpg; do
  case "$jpg" in
    */hero.jpg) width=1160 ;;
    */vignette.jpg) width=690 ;;
    */gift.jpg) width=640 ;;
    */seal.jpg) width=400 ;;
  esac
  cwebp -quiet -q 80 -m 6 -resize "$width" 0 "$jpg" -o "${jpg%.jpg}.webp"
done
