// 今天是哪个节气。算法和系数取自 Longe 的 web/season.js（D-29），按本机日历日算，不联网。
export const NAMES = '小寒 大寒 立春 雨水 惊蛰 春分 清明 谷雨 立夏 小满 芒种 夏至 小暑 大暑 立秋 处暑 白露 秋分 寒露 霜降 立冬 小雪 大雪 冬至'.split(' ');
const DAYS = [
  5.4055, 20.12, 3.87, 18.73, 5.63, 20.646, 4.81, 20.1, 5.52, 21.04, 5.678, 21.37,
  7.108, 22.83, 7.5, 23.13, 7.646, 23.042, 8.318, 23.438, 7.438, 22.36, 7.18, 21.94,
];
function begins(year, i) {
  const y = year - 2000;
  const fix = year === 2026 && i === 3 ? -1 : 0;
  return new Date(year, i >> 1, Math.floor(y * 0.2422 + DAYS[i]) - Math.floor((i < 4 ? y - 1 : y) / 4) + fix);
}
export function solarTerm(date = new Date()) {
  let i = 23;
  while (i >= 0 && date < begins(date.getFullYear(), i)) i--;
  return i < 0 ? 23 : i;
}
