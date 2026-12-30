// 首屏：把 hero.js 的画面、飞过去的话、节气题款和底下那条时间轴拴在一起。
import { Hero, SEASONS, THINGS } from './hero.js';
import { NAMES, solarTerm } from './term.js';
import './page.js';

const $ = (id) => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const still = document.documentElement.classList.contains('still');
const top = $('top');
const canvas = $('scene');
const when = $('when');
const tip = $('tip');
const today = solarTerm();
const termAt = (p) => today - 23 + p * 23; // 右端总是今天这个节气
const YEAR = [2.1, 12.4]; // 第几秒开始走这一年，走多久

let hero = null;
let scale = 1; // 画不动时降低清晰度
let t = 0; // 钟
let run = 0; // 开场放到第几秒
let playing = !still;
let goal = null; // 点了「刚打开」「一年后」，要滑到哪儿
let p = still ? 1 : 0;
let seen = true;
let last = 0;
let frames = 0;
let slow = 0;
let touched = 0;
let skip = false;
let pointer = null;
const look = [0, 0];

// —— 标题一个字一个字显出来 ——
const title = $('title');
title.setAttribute('aria-label', title.textContent);
title.replaceChildren(...Array.from(title.textContent, (ch, n) => {
  const i = document.createElement('i');
  i.textContent = ch;
  i.setAttribute('aria-hidden', 'true');
  i.style.setProperty('--n', n);
  return i;
}));
const slips = new Map(THINGS.filter((o) => o.say).map((o) => {
  const s = document.createElement('span');
  s.textContent = o.say;
  $('says').append(s);
  return [o.id, s];
}));

const image = (src) => {
  const i = new Image();
  i.src = src;
  return i.decode().then(() => i);
};

// —— 画面上的字跟着时间走 ——
let told = '';
function tell() {
  const name = NAMES[((Math.round(termAt(p)) % 24) + 24) % 24];
  const n = THINGS.filter((o) => o.id !== 'seal' && (o.at < 0 || p > o.at + 0.05)).length;
  $('bead').style.left = `${p * 100}%`;
  if (told === name + n) return;
  told = name + n;
  $('colophon').firstElementChild.textContent = name;
  const b = document.createElement('b');
  b.textContent = n;
  $('count').replaceChildren(`${name}　案上 `, b, ' 样');
  when.setAttribute('aria-valuetext', `${name}，案上 ${n} 样`);
}

function overlay() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  for (const o of hero.words()) {
    const s = slips.get(o.id);
    s.style.opacity = o.a;
    if (o.a) s.style.transform = `translate(${o.x * w}px,${o.y * h}px) translate(-50%,-50%) scale(${o.s.toFixed(3)}) rotate(${((o.x - 0.5) * 9).toFixed(1)}deg)`;
  }
  const at = pointer && hero.boxes().find((b) => pointer[0] > b.l && pointer[0] < b.r && pointer[1] > b.t && pointer[1] < b.b);
  THINGS.forEach((_, i) => (hero.hover[i] += ((at?.i === i ? 1 : 0) - hero.hover[i]) * 0.16));
  tip.classList.toggle('on', !!at);
  if (at) {
    if (tip.dataset.of !== at.thing.id) {
      tip.dataset.of = at.thing.id;
      tip.firstElementChild.textContent = at.thing.name;
      tip.lastElementChild.textContent = at.thing.note;
    }
    const half = tip.offsetWidth / 2 + 10;
    tip.style.transform = `translate(${clamp(((at.l + at.r) / 2) * w, half, w - half)}px,${at.t * h - 14}px) translate(-50%,-100%)`;
  }
}

function size() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  // 大屏上像素太多，画面里的字已经够清楚，封个顶
  const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.6e6 / (w * h))) * scale;
  canvas.width = Math.round(w * ratio);
  canvas.height = Math.round(h * ratio);
  if (still) paint();
}

function paint(open = 1) {
  if (!hero || !hero.ready(termAt(p), p > 0.99 ? 1 : 0)) return;
  hero.look = look;
  hero.draw({ p, t, term: termAt(p), open });
  tell();
  overlay();
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!hero || !seen) {
    last = 0;
    return;
  }
  // 放完以后很久没人碰：隔一帧画一次，省电
  if (!playing && goal === null && now - touched > 6000 && (skip = !skip)) return;
  const dt = last ? Math.min(now - last, 100) / 1000 : 0.016;
  if (last && run < YEAR[0] + YEAR[1] && now - last < 200) {
    if (now - last > 22) slow++;
    if (++frames === 40) {
      if (slow > 20 && scale > 0.5) {
        scale *= 0.8;
        size();
      }
      frames = slow = 0;
    }
  }
  last = now;
  t += dt;
  if (playing) {
    run += dt;
    if (run > 0.9) top.classList.add('said');
    const k = clamp((run - YEAR[0]) / YEAR[1]);
    const next = k * 0.45 + k * k * (3 - 2 * k) * 0.55;
    // 下一季的画还没下载完就先停在这一刻等它
    if (hero.ready(termAt(next), 0)) p = next;
    else run -= dt;
    if (k === 1) playing = false;
    when.value = p * 1000;
  } else if (goal !== null) {
    const step = Math.sign(goal - p) * dt * 1.5;
    p = Math.abs(goal - p) <= Math.abs(step) ? goal : p + step;
    if (p === goal) {
      goal = null;
      if (p === 0) replay();
    }
    when.value = p * 1000;
  }
  const to = pointer ?? [0.5, 0.5];
  look[0] += ((to[0] - 0.5) * 2 - look[0]) * (1 - Math.exp(-dt * 3));
  look[1] += ((0.5 - to[1]) * 2 - look[1]) * (1 - Math.exp(-dt * 3));
  paint(clamp((run - 0.12) / 1.9));
}

function replay() {
  run = YEAR[0];
  playing = true;
}
function go(to) {
  touched = performance.now();
  playing = false;
  run = 99;
  top.classList.add('said');
  if (still) {
    p = to;
    when.value = p * 1000;
    paint();
  } else goal = to;
}
when.addEventListener('input', () => {
  touched = performance.now();
  playing = false;
  goal = null;
  run = 99;
  top.classList.add('said');
  p = when.value / 1000;
  if (still) paint();
});
$('begin').addEventListener('click', () => (p < 0.01 && !still ? replay() : go(0)));
$('finish').addEventListener('click', () => go(1));

top.addEventListener('pointermove', (e) => {
  touched = performance.now();
  if (e.pointerType === 'mouse') pointer = [e.clientX / canvas.clientWidth, (e.clientY - top.getBoundingClientRect().top) / canvas.clientHeight];
}, { passive: true });
top.addEventListener('pointerleave', () => (pointer = null));
top.addEventListener('click', (e) => {
  // 手指点一下，看看那是什么
  if (e.pointerType === 'mouse' || e.target.closest('a,button,input')) return;
  touched = performance.now();
  pointer = [e.clientX / canvas.clientWidth, (e.clientY - top.getBoundingClientRect().top) / canvas.clientHeight];
  if (still) paint();
});
addEventListener('scroll', () => pointer && matchMedia('(hover: none)').matches && (pointer = null), { passive: true });
new IntersectionObserver(([e]) => (seen = e.isIntersecting)).observe(top);
new ResizeObserver(size).observe(canvas);

const arts = [];
let seal;
async function start() {
  const probe = Hero.prototype.season;
  const order = [...new Set(Array.from({ length: 24 }, (_, i) => probe(termAt(still ? 1 - i / 23 : i / 23)).a))];
  try {
    const wait = (work) => Promise.race([work, new Promise((r) => setTimeout(r, 3500))]);
    [seal, arts[order[0]]] = await Promise.all([
      seal ?? image('/favicon.svg').catch(() => null),
      arts[order[0]] ?? image(`/art/${SEASONS[order[0]]}.webp`),
      wait(document.fonts.load('400 20px Zhuque', '攒')).catch(() => null),
    ]);
    size();
    hero = new Hero(canvas, arts, seal);
  } catch (e) {
    console.warn('首屏改用静态图：', e?.message ?? e);
    top.classList.add('flat', 'said');
    return;
  }
  for (const i of order.slice(1)) {
    arts[i] ??= await image(`/art/${SEASONS[i]}.webp`).catch(() => arts[order[0]]);
    hero?.setArt(i, arts[i]);
  }
  if (still) paint();
}
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  hero = null;
});
canvas.addEventListener('webglcontextrestored', start);

// 从别处回来，或者刷新时停在下面：不重放开场
if (scrollY > innerHeight * 0.6) {
  playing = false;
  run = 99;
  p = 1;
}
if (still) top.classList.add('said');
when.value = p * 1000;
tell();
start().then(() => still && paint());
requestAnimationFrame(frame);
