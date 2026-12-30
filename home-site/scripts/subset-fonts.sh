#!/usr/bin/env bash
# 标题字体只留页面里用到的字。改了 public/ 里的中文要重跑一次。
# 用法：PY=装了 fonttools 和 brotli 的 python FONT=朱雀仿宋.ttf bash scripts/subset-fonts.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
text="$(mktemp)"
trap 'rm -f "$text"' EXIT
cat public/*.html public/*.js > "$text"
printf '%s' '小寒大寒立春雨水惊蛰春分清明谷雨立夏小满芒种夏至小暑大暑立秋处暑白露秋分寒露霜降立冬小雪大雪冬至0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzǎáàāóòōéèēíìīúùūǘ，。、；：？！「」『』《》（）—…· ' >> "$text"
"${PY:-python3}" -m fontTools.subset "${FONT:?要给出朱雀仿宋的 ttf}" --text-file="$text" --flavor=woff2 --layout-features='*' --output-file=public/fonts/zhuque.woff2
ls -la public/fonts/zhuque.woff2
