// 首屏以下用到的那几样东西：和首屏同一套脸，画成透明底的立面图，下面带木座。
import { drawFace } from './paint.js';

// 宽、高的单位和首屏一致，100 个单位是场景里的 1
export const SIZE = {
  agent: [176, 100], rules: [122, 112], notes: [262, 128], skills: [202, 142],
  weekly: [176, 246], read: [166, 252], todo: [146, 176], codex: [176, 100],
};

function foot(c, w, h, width) {
  const x = (w - width) / 2;
  const g = c.createLinearGradient(0, h - 12, 0, h);
  g.addColorStop(0, '#6b3a29');
  g.addColorStop(0.35, '#4c261a');
  g.addColorStop(1, '#2c130c');
  c.fillStyle = g;
  c.beginPath();
  c.roundRect(x, h - 12, width, 12, [3, 3, 1, 1]);
  c.fill();
  c.fillStyle = 'rgb(255 220 190 / .25)';
  c.fillRect(x + 2, h - 11.6, width - 4, 0.8);
}
// 一块立着的板：脸贴在前面，右边和下边露一点厚度
function slab(c, name, w, h, dark) {
  const m = 2;
  const fw = w - m * 2;
  const fh = h - 12;
  c.fillStyle = dark ? '#5a3122' : '#d2c7b0';
  c.beginPath();
  c.roundRect(m + 0.6, 1.8, fw, fh, 9);
  c.fill();
  c.save();
  c.beginPath();
  c.roundRect(m, 1, fw, fh, 8.5);
  c.clip();
  c.translate(m, 1);
  drawFace(c, name, fw, fh);
  c.restore();
  c.lineWidth = 0.9;
  c.strokeStyle = dark ? '#7a4632' : 'rgb(255 255 255 / .85)';
  c.beginPath();
  c.roundRect(m + 0.45, 1.45, fw - 0.9, fh - 0.9, 8);
  c.stroke();
  foot(c, w, h, w * 0.62);
}
// 把一张脸竖着切成几条，一条一条摆
function strips(c, name, n, w, h, put) {
  const face = document.createElement('canvas');
  const k = c.getTransform().a;
  face.width = Math.ceil(w * k);
  face.height = Math.ceil(h * k);
  const f = face.getContext('2d');
  f.scale(k, k);
  drawFace(f, name, w, h);
  const pw = w / n;
  for (let i = 0; i < n; i++) {
    c.save();
    put(i, pw, () => c.drawImage(face, i * pw * k, 0, pw * k, h * k, 0, 0, pw, h));
    c.restore();
  }
}

export function paintThing(id, scale) {
  const [w, h] = SIZE[id];
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const c = canvas.getContext('2d');
  c.scale(scale, scale);
  if (id === 'agent' || id === 'codex') slab(c, id, w, h, true);
  else if (id === 'notes') {
    // 经折装立起来，一折高一折低
    const lean = 0.17;
    strips(c, 'notes', 7, w - 4, h - 14, (i, pw, draw) => {
      const up = i % 2 ? 1 : -1;
      c.transform(1, up * lean, 0, 1, 2 + i * pw, (up > 0 ? 1 : 1 + pw * lean) + (i % 2 ? 0 : 0));
      draw();
      c.fillStyle = up > 0 ? 'rgb(255 255 255 / .10)' : 'rgb(74 54 20 / .13)';
      c.fillRect(0, 0, pw, h - 14);
    });
  } else if (id === 'skills') {
    const drop = [3, 1, 2, 0, 2, 1, 3, 1, 2];
    strips(c, 'skills', 9, w - 4, h - 4, (i, pw, draw) => {
      c.translate(2 + i * pw, drop[i]);
      c.beginPath();
      c.roundRect(0.5, 0, pw - 1.3, h - 4, 3);
      c.clip();
      draw();
      c.fillStyle = 'rgb(255 244 210 / .3)';
      c.fillRect(0.5, 0, 0.9, h);
    });
  } else if (id === 'rules') {
    const tall = [0, 12, 19];
    const turn = [-0.012, 0.008, 0.02];
    strips(c, 'rules', 3, w - 12, h - 8, (i, pw, draw) => {
      c.translate(6 + i * pw + pw / 2, 2 + tall[i]);
      c.rotate(turn[i]);
      c.translate(-pw / 2, 0);
      c.shadowColor = 'rgb(20 10 0 / .3)';
      c.shadowBlur = 5 * scale;
      c.shadowOffsetY = 1.5 * scale;
      c.fillStyle = '#efe7d6';
      c.beginPath();
      c.roundRect(2.4, 0, pw - 4.8, h, 2);
      c.fill();
      c.shadowColor = 'transparent';
      c.clip();
      draw();
    });
    foot(c, w, h, w - 2);
  } else slab(c, id, w, h, false);
  return canvas;
}

// 把页面里的 <figure data-face> 都画出来：一张正面，一张倒影
export function mount(root) {
  const scale = Math.min(3, Math.max(2, (devicePixelRatio || 1) * 1.35));
  for (const figure of root.querySelectorAll('figure[data-face]')) {
    if (figure.querySelector('.thing')) continue;
    const id = figure.dataset.face;
    figure.style.setProperty('--w', figure.dataset.w ?? SIZE[id][0]);
    const box = document.createElement('div');
    box.className = 'thing';
    const face = paintThing(id, scale);
    box.append(face);
    const mirror = document.createElement('div');
    mirror.className = 'mirror';
    const copy = document.createElement('canvas');
    copy.width = face.width;
    copy.height = face.height;
    copy.getContext('2d').drawImage(face, 0, 0);
    mirror.append(copy);
    figure.prepend(box, mirror);
  }
}
