// 首屏以下：对话里留下的四样东西、拿走一样、改一款应用、剪线，还有页面底下那张小案头。
import { mount, paintThing, SIZE } from './things.js';
import { nacre } from './nacre.js';
import { loom, name } from './rope.js';

const $ = (id) => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const still = document.documentElement.classList.contains('still');
const later = (section, work) => {
  const see = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting) return;
    see.disconnect();
    work();
  }, { rootMargin: '120% 0px' });
  see.observe(section);
};
// 浏览器不让存的时候，页面照常用，只是下次不记得
const memory = {
  get(key) {
    try {
      return JSON.parse(localStorage.getItem(`longe.${key}`));
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      if (value === null) localStorage.removeItem(`longe.${key}`);
      else localStorage.setItem(`longe.${key}`, JSON.stringify(value));
    } catch {}
  },
};
const fontReady = Promise.race([document.fonts.load('400 20px Zhuque', '攒'), new Promise((r) => setTimeout(r, 3500))]).catch(() => {});

// —— 攒 ——
later($('zan'), () => {
  try {
    nacre($('zan'), $('inlay'));
  } catch (e) {
    console.warn('螺钿没画出来：', e.message);
  }
});

// —— 聊完了，东西放哪 ——
later($('keep'), async () => {
  await fontReady;
  const talk = $('talk');
  const chat = talk.querySelector('.chat');
  const list = chat.querySelector('ol');
  const says = [...talk.querySelectorAll('.say')];
  const cards = [...talk.querySelectorAll('.cards li')];
  const bench = talk.querySelector('.bench');
  const things = [...bench.querySelectorAll('figure')];
  mount(bench);
  const at = [34, 336, 500, 744];
  things.forEach((f, i) => f.style.setProperty('--x', at[i]));
  if (still) return things.forEach((f) => f.classList.add('on'));

  let marks = [];
  let from = 0;
  let to = 0;
  let step = -1;
  function lay() {
    const h = chat.clientHeight;
    from = h * 0.42;
    to = -(list.offsetHeight - h * 0.06);
    marks = says.map((li) => li.offsetTop + li.offsetHeight / 2);
    slide();
    move();
  }
  // 窄屏放不下一整张案，跟着正在说的那样往左挪
  function slide() {
    const span = +getComputedStyle(bench).getPropertyValue('--span');
    const k = bench.clientWidth / span;
    const i = clamp(step, 1, 4) - 1;
    const need = at[i] + SIZE[things[i].dataset.face][0] + 26 - span;
    bench.style.setProperty('--slide', `${span < 900 ? -Math.max(0, need) * k : 0}px`);
  }
  function move() {
    const r = talk.getBoundingClientRect();
    const y = from + (to - from) * clamp(-r.top / (r.height - innerHeight));
    list.style.transform = `translateY(${y}px)`;
    const line = chat.clientHeight * 0.47;
    const n = marks.filter((m) => m + y < line).length;
    if (n === step) return;
    const forward = n === step + 1 && step >= 0;
    step = n;
    says.forEach((li, i) => li.classList.toggle('on', i < n));
    cards.forEach((li, i) => li.classList.toggle('on', i === Math.max(0, n - 1) && n > 0));
    slide();
    if (forward) fly(says[n - 1], things[n - 1]);
    things.forEach((f, i) => {
      if (i !== n - 1 || !forward) f.classList.toggle('on', i < n);
    });
  }
  // 那句话从对话里飞过来，落进漆面，东西才升起来
  function fly(li, figure) {
    const a = li.getBoundingClientRect();
    const box = bench.getBoundingClientRect();
    const b = figure.getBoundingClientRect();
    const slip = document.createElement('span');
    slip.className = 'slip';
    slip.setAttribute('aria-hidden', 'true');
    slip.textContent = li.textContent.replace(/[。，]$/, '');
    document.body.append(slip);
    const s = slip.getBoundingClientRect();
    const x0 = a.left + a.width / 2 - s.width / 2;
    const y0 = a.top + a.height / 2 - s.height / 2;
    const x1 = clamp(b.left + b.width / 2, box.left + 20, box.right - 20) - s.width / 2;
    const y1 = b.bottom - s.height / 2;
    const frames = [];
    for (let i = 0; i <= 20; i++) {
      const k = i / 20;
      const e = k * k * (3 - 2 * k);
      const y = y0 + (y1 - y0) * e - Math.sin(Math.PI * e) * Math.min(150, innerHeight * 0.16);
      frames.push({ transform: `translate(${x0 + (x1 - x0) * e}px,${y}px) rotate(${Math.sin(k * 6) * 4}deg) scale(${1 - 0.4 * Math.max(0, k - 0.8) * 5})`, opacity: k < 0.08 ? k / 0.08 : k > 0.93 ? (1 - k) / 0.07 : 1 });
    }
    slip.animate(frames, { duration: 820, easing: 'linear' }).onfinish = () => slip.remove();
    const mine = says.indexOf(li) + 1;
    setTimeout(() => step >= mine && figure.classList.add('on'), 700);
  }
  let queued = false;
  addEventListener('scroll', () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      move();
    });
  }, { passive: true });
  new ResizeObserver(lay).observe(chat);
  lay();
});

// —— 拿走一样 ——
later($('take'), async () => {
  await fontReady;
  const table = $('table');
  mount(table);
  const seat = table.querySelector('.seat');
  const todo = table.querySelector('[data-face="todo"]');
  const plug = $('plug');
  const result = $('result');
  const label = { model: '换个模型', agent: '换个 Agent', app: '卸掉一款应用' };
  const back = { model: '换回 DeepSeek', agent: '换回 Longe Agent', app: '装回来' };
  const says = {
    model: ['又换回 DeepSeek 了。桌上还是那些东西。', '换成 Kimi 了，刚才那段话接着聊。笔记、规矩、技能、应用，一样没少。DeepSeek、OpenAI、Anthropic，还有预置的四十多家，都能换上来。'],
    agent: ['Longe Agent 回来了，又能动手了。', 'Codex 坐上来了，Claude Code 和 pi 也行。眼下它们只看不写，改法写给你。桌上的东西照旧。'],
    app: ['装回来了，23 条都在。先前给过它的权限不会自己回来，要你再点一次头。', '待办卸掉了，你记的 23 条没走，随时能导出。'],
  };
  const face = (id) => {
    const scale = Math.min(3, Math.max(2, (devicePixelRatio || 1) * 1.35));
    const art = paintThing(id, scale);
    for (const c of seat.querySelectorAll('canvas')) {
      const g = c.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(art, 0, 0);
    }
  };
  for (const button of document.querySelectorAll('[data-pull]')) {
    button.addEventListener('click', () => {
      const what = button.dataset.pull;
      const on = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', on);
      button.textContent = on ? back[what] : label[what];
      result.textContent = says[what][+on];
      if (what === 'model') {
        const swap = () => (plug.textContent = on ? 'Kimi' : 'DeepSeek');
        if (still) swap();
        else plug.animate([{ transform: 'none' }, { transform: 'rotateX(90deg)' }], { duration: 170, easing: 'ease-in' }).onfinish = () => {
          swap();
          plug.animate([{ transform: 'rotateX(-90deg)' }, { transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2,1.3,.4,1)' });
        };
      } else if (what === 'agent') {
        seat.classList.add('gone');
        setTimeout(() => {
          face(on ? 'codex' : 'agent');
          seat.classList.remove('gone');
        }, still ? 0 : 820);
      } else {
        todo.classList.toggle('gone', on);
        todo.classList.toggle('left', on);
      }
    });
  }
});

// —— 拆开改 ——
const PLAIN = `<h1>待办</h1>
<label><input type="checkbox" checked><span>给客户回合同</span></label>
<label><input type="checkbox"><span>录第二课</span></label>
<label><input type="checkbox"><span>订年会场地</span></label>

<style>
  body  { font: 17px/1.7 system-ui; margin: 26px 30px }
  body  { background: #fffefb; color: #26241f }
  h1    { font-size: 1.6em; color: #a8321f }
  label { display: block; padding: 11px 0 }
  label { border-top: 1px solid #e8e1d2 }
  input { accent-color: #a8321f; margin-right: 12px }
  input:checked + span { opacity: .45 }
</style>
`;
const EDITS = {
  teal: (s) => s.replaceAll('#a8321f', '#1c7a70'),
  big: (s) => s.replace('17px/1.7', '22px/1.7'),
  add: (s) => (s.includes('买花') ? s : s.replace(/(<label>.*<\/label>\n)(?![\s\S]*<label>)/, '$1<label><input type="checkbox"><span>买花</span></label>\n')),
  night: (s) => s.replace('background: #fffefb; color: #26241f', 'background: #1d2022; color: #ece7db').replace('#e8e1d2', '#3a3f42').replaceAll('#a8321f', '#e07a5f').replaceAll('#1c7a70', '#7fcfc0'),
};
later($('open'), () => {
  const code = $('code');
  const lines = $('lines');
  const install = $('install');
  const version = $('version');
  const kept = memory.get('todo');
  const mine = typeof kept?.code === 'string' && kept.code.length < 20000 && Number.isInteger(kept.build);
  let build = mine ? kept.build : 0;
  let used = mine ? kept.code : PLAIN;
  code.value = used;

  const show = () => {
    // 预览关在沙箱里：不跑脚本，也不联网
    $('preview').srcdoc = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${used}`;
    version.textContent = `1.0.${build}`;
    tint(used);
  };
  // 简单上个色：标签、颜色，还有这次改过的行
  function mark() {
    const before = new Set(used.split('\n'));
    let changed = 0;
    lines.replaceChildren(...code.value.split('\n').map((line) => {
      const row = document.createElement('span');
      if (line.trim() && !before.has(line)) {
        row.className = 'new';
        changed++;
      }
      for (const part of line.split(/(<\/?[a-z0-9]+|#[0-9a-f]{3,8}\b)/i)) {
        if (!part) continue;
        const tag = part[0] === '<' ? 'em' : /^#[0-9a-f]{3,8}$/i.test(part) ? 'u' : null;
        if (tag) {
          const e = document.createElement(tag);
          e.textContent = part;
          row.append(e);
        } else row.append(part);
      }
      if (!line) row.append(' ');
      return row;
    }));
    const dirty = code.value !== used;
    $('changed').textContent = dirty ? `改了 ${Math.max(1, changed)} 行，还没装` : build ? '装着的就是这一版' : '没改过';
    install.disabled = !dirty;
    for (const b of document.querySelectorAll('[data-edit]')) b.disabled = EDITS[b.dataset.edit](code.value) === code.value;
    $('again').hidden = code.value === PLAIN;
    follow();
  }
  const follow = () => {
    lines.scrollTop = code.scrollTop;
    lines.scrollLeft = code.scrollLeft;
  };
  code.addEventListener('input', mark);
  code.addEventListener('scroll', follow, { passive: true });
  for (const b of document.querySelectorAll('[data-edit]')) {
    b.addEventListener('click', () => {
      code.value = EDITS[b.dataset.edit](code.value);
      mark();
    });
  }
  $('again').addEventListener('click', () => {
    code.value = PLAIN;
    mark();
    code.focus({ preventScroll: true });
  });
  install.addEventListener('click', () => {
    used = code.value;
    build++;
    memory.set('todo', { code: used, build });
    show();
    mark();
    version.classList.remove('bump');
    void version.offsetWidth;
    version.classList.add('bump');
    shelf.add('open');
    install.focus({ preventScroll: true });
  });
  show();
  mark();
});

// —— 接线、绳名 ——
later($('wires'), async () => {
  await fontReady;
  const root = $('loom');
  mount(root);
  loom(root, $('wirewords'));
});
later($('name'), () => name($('rope')));

$('copy').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  try {
    await navigator.clipboard.writeText($('cmd').textContent);
    button.textContent = '复制好了';
  } catch {
    getSelection().selectAllChildren($('cmd'));
    button.textContent = '已选中';
  }
  setTimeout(() => (button.textContent = '复制'), 1800);
});

// —— 你的案头：看过哪一段，案上就多一枚签，下次来还在 ——
const shelf = (() => {
  const root = $('shelf');
  const sections = [...document.querySelectorAll('[data-keep]')];
  let have = (memory.get('shelf') ?? []).filter?.((id) => sections.some((s) => s.id === id)) ?? [];
  const list = root.querySelector('ol');
  const items = new Map(sections.map((s) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = `#${s.id}`;
    a.title = s.dataset.keep;
    a.setAttribute('aria-label', s.dataset.keep);
    a.textContent = s.dataset.mark;
    li.append(a);
    li.hidden = !have.includes(s.id);
    list.append(li);
    return [s.id, li];
  }));
  const back = have.length;
  function say() {
    $('kept').textContent = have.length === sections.length ? '七样攒齐了，下次来还在' : back && have.length === back ? `上次攒的 ${have.length} 样还在` : `你在这页攒了 ${have.length} 样`;
    place();
  }
  function place() {
    root.hidden = !have.length;
    root.classList.toggle('away', scrollY < innerHeight * 0.75);
  }
  function add(id) {
    if (have.includes(id)) return;
    have.push(id);
    memory.set('shelf', have);
    items.get(id).hidden = false;
    say();
  }
  $('clear').addEventListener('click', () => {
    have = [];
    memory.set('shelf', null);
    memory.set('todo', null);
    for (const li of items.values()) li.hidden = true;
    place();
  });
  // 在一段上停过一会儿才算看过，划过去的不算
  const timers = new Map();
  const see = new IntersectionObserver((list) => {
    for (const e of list) {
      clearTimeout(timers.get(e.target.id));
      if (e.isIntersecting) timers.set(e.target.id, setTimeout(() => add(e.target.id), 1300));
    }
  }, { rootMargin: '-45% 0px -45% 0px' });
  sections.forEach((s) => see.observe(s));
  addEventListener('scroll', place, { passive: true });
  if (have.length) say();
  return { add, tint: (color) => items.get('open').style.setProperty('--tint', color) };
})();
// 改过的待办是什么颜色，那枚签就是什么颜色
function tint(source) {
  const color = /h1\s*\{[^}]*?(#[0-9a-f]{3,8})\b/i.exec(source)?.[1] ?? '#a8321f';
  shelf.tint(color);
  document.querySelector('.glyph').style.background = color;
}
