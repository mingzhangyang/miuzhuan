#!/bin/sh
# Downloads the sources and regenerates data/seal/. Run from the repository root.
set -e
D=scripts/sealdata
W=${WORK:-.sealwork}
mkdir -p "$W"
[ -f "$W/seal.ttf" ] || curl -fL -o "$W/seal.ttf" "https://www.cns11643.gov.tw/download/%E5%AD%97%E5%9E%8B%E4%B8%8B%E8%BC%89%601q%60%E8%AA%AA%E6%96%87%E8%A7%A3%E5%AD%97True%60w%60Type%E5%AD%97%E5%9E%8B/name/ebas927.ttf"
[ -f "$W/dictionary.txt" ] || curl -fL -o "$W/dictionary.txt" https://raw.githubusercontent.com/skishore/makemeahanzi/master/dictionary.txt
[ -d "$W/package/data" ] || (cd "$W" && npm pack opencc-data@1.4.2 --silent && tar xzf opencc-data-1.4.2.tgz)
[ -f "$W/glyphs.json" ] || OMP_NUM_THREADS=1 python3 "$D/glyphs.py" "$W/seal.ttf" "$W/glyphs.json"
python3 "$D/build.py" "$W/glyphs.json" "$W/package/data" "$W/dictionary.txt" data data/seal
