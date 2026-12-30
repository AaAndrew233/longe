// 案上每样东西的脸，用 Canvas 画成纹理。100 个单位等于场景里的 1 个长度。
// 内容是示意，用词和 Longe 里的一致。
export const SANS = '-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
export const SONG = 'Zhuque,"Songti SC","STSong","Noto Serif CJK SC",serif';

const INK = '#26241f';
const DIM = '#837d70';
const FAINT = '#d9d3c5';
const RED = '#a8321f';
const TEAL = '#8fd0c4';

const font = (c, size, family = SANS, weight = 400) => (c.font = `${weight} ${size}px ${family}`);
function text(c, s, x, y, color = INK, align = 'left') {
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  c.fillText(s, x, y);
}
function box(c, x, y, w, h, r, fill) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
}
function paper(c, w, h, top = '#fdfbf6', low = '#f4efe4') {
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, top);
  g.addColorStop(1, low);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
}
// 字从上往下排，一列一列往左走
function vertical(c, s, x, y, step) {
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const [i, ch] of Array.from(s).entries()) c.fillText(ch, x, y + i * step);
}
function head(c, w, name, note, tint) {
  box(c, 12, 13, 17, 17, 4.5, tint);
  font(c, 10.5, SONG, 600);
  text(c, name[0], 20.5, 25.4, '#fffaf0', 'center');
  font(c, 12.5, SANS, 600);
  text(c, name, 35, 26, INK);
  font(c, 7.6);
  text(c, note, w - 12, 25.4, DIM, 'right');
  c.fillStyle = FAINT;
  c.fillRect(12, 38, w - 24, 0.7);
}

const faces = {
  // 一位 Agent，桌上最早就在的
  agent(c, w, h, name = 'Longe Agent', note = '说说要做什么') {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#262b2e');
    g.addColorStop(1, '#15181a');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = TEAL;
    const x = 24;
    const y = 27;
    const dots = [[0, 0]];
    for (let i = 0; i < 8; i++) dots.push([Math.sin((i * Math.PI) / 4) * 9, -Math.cos((i * Math.PI) / 4) * 9]);
    for (const [dx, dy] of dots) {
      c.beginPath();
      c.arc(x + dx, y + dy, 1.9, 0, 7);
      c.fill();
    }
    font(c, 13.5, SANS, 600);
    text(c, name, 43, 31.8, '#f1ede2');
    box(c, 12, 48, w - 24, 26, 7, 'rgb(255 255 255 / .075)');
    font(c, 9.6);
    text(c, note, 23, 64.4, '#a9aaa4');
    c.fillStyle = TEAL;
    c.fillRect(19, 55.5, 1.1, 11);
    box(c, w - 33, 53, 16, 16, 5, '#b9402b');
    c.strokeStyle = '#fff5e6';
    c.lineWidth = 1.3;
    c.lineCap = c.lineJoin = 'round';
    c.beginPath();
    c.moveTo(w - 25, 65);
    c.lineTo(w - 25, 57.4);
    c.moveTo(w - 28, 60.2);
    c.lineTo(w - 25, 57.2);
    c.lineTo(w - 22, 60.2);
    c.stroke();
  },

  codex: (c, w, h) => faces.agent(c, w, h, 'Codex', '只看不写，改法写给你'),

  // 读书：划线的那几句会进笔记。引文出自《庄子·养生主》
  read(c, w, h) {
    paper(c, w, h, '#fbf7ea', '#f1ead8');
    head(c, w, '灯下', '养生主', '#5d7f78');
    const lines = ['庖丁为文惠君解牛', '手之所触肩之所倚', '足之所履膝之所踦', '砉然向然奏刀騞然', '莫不中音合于桑林', '之舞乃中经首之会'];
    const step = 21.5;
    const gap = (w - 30) / lines.length;
    font(c, 14.5, SONG);
    for (const [i, line] of lines.entries()) {
      const x = w - 15 - gap * (i + 0.5);
      if (i === 1 || i === 2) {
        box(c, x - 10, 47, 20, step * 8 + 2, 3, 'rgb(168 50 31 / .1)');
        c.strokeStyle = RED;
        c.lineWidth = 0.9;
        c.beginPath();
        c.moveTo(x - 11.5, 49);
        c.lineTo(x - 11.5, 47 + step * 8);
        c.stroke();
      }
      c.fillStyle = INK;
      vertical(c, line, x, 59, step);
    }
  },

  // 书稿：删一句、加一句都看得见
  book(c, w, h) {
    paper(c, w, h);
    head(c, w, '书稿', '第 3 稿', '#7b6a8c');
    font(c, 15.5, SONG);
    text(c, '第三章　怎样算做完', 13, 60);
    const bar = (y, len, color = '#e2dccf') => box(c, 13, y, len, 4.6, 2.3, color);
    const full = w - 26;
    [74, 85, 96].forEach((y, i) => bar(y, full * [1, 0.96, 0.6][i]));
    box(c, 8, 109, w - 16, 23, 4, 'rgb(168 50 31 / .09)');
    font(c, 9.2);
    text(c, '−', 14, 123.6, RED);
    text(c, '测试通过就算做完。', 24, 123.6, '#8c3b2b');
    c.fillStyle = '#a8321f';
    c.fillRect(24, 120.3, 80, 0.8);
    box(c, 8, 135, w - 16, 36, 4, 'rgb(60 122 92 / .12)');
    text(c, '+', 14, 149.4, '#2f6d50');
    text(c, '照验收单一条条试过，', 24, 149.4, '#2c5a45');
    text(c, '没试的写「没试」。', 24, 162.8, '#2c5a45');
    [184, 195, 206, 217].forEach((y, i) => bar(y, full * [0.98, 1, 0.9, 0.42][i]));
    font(c, 7.6);
    text(c, '12,480 字', 13, h - 12, DIM);
  },

  // 做到第三次，留在案头的那款应用
  weekly(c, w, h) {
    paper(c, w, h);
    head(c, w, '周报', '第 52 周', '#a5613c');
    font(c, 8.4);
    text(c, '这周做完', 13, 54, DIM);
    font(c, 25, SONG);
    text(c, '14', 13, 79);
    font(c, 9);
    text(c, '件，比上周多 3 件', 43, 78, DIM);
    const v = [5, 7, 6, 9, 8, 11, 14];
    const bw = (w - 26) / v.length;
    for (const [i, n] of v.entries()) {
      const bh = n * 4.5;
      box(c, 13 + i * bw + 2.6, 158 - bh, bw - 5.2, bh, [3, 3, 0, 0], i === v.length - 1 ? RED : '#d8c9b3');
    }
    c.fillStyle = FAINT;
    c.fillRect(13, 158, w - 26, 0.8);
    font(c, 9.2);
    ['定价方案交给客户了', '验收单又过了两条', '第三章改完一稿'].forEach((s, i) => {
      c.fillStyle = RED;
      c.beginPath();
      c.arc(16, 174 + i * 17, 1.6, 0, 7);
      c.fill();
      text(c, s, 23, 177.3 + i * 17);
    });
  },

  // 报价单：规矩里那句「写含税价」在这儿用上了
  quote(c, w, h) {
    paper(c, w, h);
    head(c, w, '报价单', 'Q-118', '#4f7080');
    font(c, 7.8);
    const right = w - 13;
    text(c, '项目', 13, 54, DIM);
    text(c, '单价', w * 0.62, 54, DIM, 'right');
    text(c, '金额', right, 54, DIM, 'right');
    const rows = [
      ['设计 3 天', '1,200', '3,600'],
      ['开发 8 天', '1,500', '12,000'],
      ['验收 1 次', '800', '800'],
    ];
    font(c, 9.4);
    rows.forEach((row, i) => {
      const y = 74 + i * 21;
      text(c, row[0], 13, y);
      text(c, row[1], w * 0.62, y, DIM, 'right');
      text(c, row[2], right, y, INK, 'right');
      c.fillStyle = FAINT;
      c.fillRect(13, y + 6.6, w - 26, 0.6);
    });
    font(c, 8.6);
    text(c, '合计', 13, 141, DIM);
    text(c, '16,400', right, 141, DIM, 'right');
    font(c, 10.4, SANS, 600);
    text(c, '含税 6%', 13, 162);
    font(c, 18, SONG);
    text(c, '17,384', right, 163.5, RED, 'right');
    c.save();
    c.translate(w * 0.42, 198);
    c.rotate(-0.13);
    c.globalAlpha = 0.8;
    c.strokeStyle = RED;
    c.lineWidth = 1.5;
    box(c, -29, -13, 58, 25, 4);
    c.stroke();
    font(c, 12, SONG, 600);
    text(c, '照规矩办', 0, 4.2, RED, 'center');
    c.restore();
  },

  todo(c, w, h) {
    paper(c, w, h);
    head(c, w, '待办', '还剩 2', '#6d7b52');
    const rows = [
      ['给客户回合同', 1],
      ['录第二课', 1],
      ['订年会场地', 0],
      ['交四季度税', 0],
    ];
    rows.forEach(([s, done], i) => {
      const y = 57 + i * 24;
      box(c, 13, y - 9, 11.5, 11.5, 3, done ? '#6d7b52' : null);
      c.lineWidth = 1;
      c.strokeStyle = done ? '#6d7b52' : '#a59f91';
      c.stroke();
      if (done) {
        c.strokeStyle = '#fff';
        c.lineWidth = 1.6;
        c.lineCap = c.lineJoin = 'round';
        c.beginPath();
        c.moveTo(16, y - 3.2);
        c.lineTo(18.2, y - 0.8);
        c.lineTo(22, y - 5.8);
        c.stroke();
      }
      font(c, 10);
      text(c, s, 31, y + 0.8, done ? '#9a9486' : INK);
      if (done) {
        c.fillStyle = '#b9b3a5';
        c.fillRect(31, y - 2.7, c.measureText(s).width, 0.8);
      }
    });
  },

  // 拾页：经折装，七折。每折一条笔记，都带出处
  notes(c, w, h, n = 7) {
    const pw = w / n;
    const notes = [
      null,
      ['定价', '按天算，', '不按人', '头算。'],
      ['解牛', '手之所', '触，肩之', '所倚。'],
      ['合同', '第 7 条', '先看违', '约金。'],
      ['第二课', '先演示，', '再讲道', '理。'],
      ['验收', '没试过', '的，不写', '通过。'],
      ['书名', '还没定。'],
    ];
    for (let i = 0; i < n; i++) {
      c.save();
      c.translate(i * pw, 0);
      const g = c.createLinearGradient(0, 0, pw, 0);
      const cover = i === 0;
      g.addColorStop(0, cover ? '#37535c' : i % 2 ? '#fffdf8' : '#efe8d9');
      g.addColorStop(1, cover ? '#2b434b' : i % 2 ? '#efe8d9' : '#fffdf8');
      c.fillStyle = g;
      c.fillRect(0, 0, pw + 0.5, h);
      if (cover) {
        box(c, pw / 2 - 9, 13, 18, 52, 1.5, '#f6efdf');
        font(c, 13.5, SONG);
        c.fillStyle = INK;
        vertical(c, '拾页', pw / 2, 28, 21);
      } else {
        const [t, ...rest] = notes[i];
        font(c, 9.4, SONG, 600);
        text(c, t, 6, 22, i === 2 ? RED : INK);
        font(c, 7.1);
        rest.forEach((s, k) => text(c, s, 6, 36 + k * 11.5, '#57524a'));
        c.fillStyle = '#c6bda9';
        c.fillRect(6, h - 22, pw - 14, 0.6);
        font(c, 5.6);
        text(c, '出处 ↗', 6, h - 12, '#8a8474');
      }
      c.restore();
    }
  },

  // 技能库：一卷竹简，一根一项
  skills(c, w, h, n = 9) {
    const pw = w / n;
    const names = ['定需求', '挑漏洞', '做验收', '灯下排版', '写周报', '审合同', '改错字', '录课稿', ''];
    for (let i = 0; i < n; i++) {
      c.save();
      c.translate(i * pw, 0);
      const g = c.createLinearGradient(0, 0, pw, 0);
      g.addColorStop(0, '#b99a62');
      g.addColorStop(0.22, '#dcc592');
      g.addColorStop(0.7, '#d3b981');
      g.addColorStop(1, '#a98a54');
      c.fillStyle = g;
      c.fillRect(0, 0, pw + 0.5, h);
      c.fillStyle = 'rgb(96 66 24 / .1)';
      for (let k = 0; k < 9; k++) c.fillRect(2 + ((k * 7.3 + i * 5) % (pw - 4)), 0, 0.45, h);
      c.fillStyle = '#2f2413';
      font(c, 11.6, SONG, 600);
      vertical(c, names[i], pw / 2, 41, 17);
      // 两道编绳
      for (const y of [20, h - 22]) {
        c.fillStyle = '#7c2417';
        c.fillRect(0, y - 1.5, pw + 0.5, 3);
        c.fillStyle = 'rgb(255 214 190 / .35)';
        c.fillRect(0, y - 1.5, pw + 0.5, 0.8);
      }
      c.restore();
    }
  },

  // 规矩：原话一句一签
  rules(c, w, h, n = 3) {
    const pw = w / n;
    ['报价写含税价', '周五不上线', '称呼用您'].forEach((s, i) => {
      c.save();
      c.translate(i * pw, 0);
      const g = c.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#fbf6ea');
      g.addColorStop(1, '#ece3d0');
      c.fillStyle = g;
      c.fillRect(0, 0, pw + 0.5, h);
      c.fillStyle = RED;
      c.fillRect(0, 0, pw + 0.5, 7);
      c.fillStyle = INK;
      font(c, 11, SONG, 600);
      vertical(c, s, pw / 2, 20, 13);
      c.restore();
    });
  },
};

export const drawFace = (c, name, w, h) => faces[name](c, w, h);

export function paintFace(name, w, h, scale) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const c = canvas.getContext('2d');
  c.scale(scale, scale);
  faces[name](c, w, h);
  return canvas;
}

// 印章的正面：朱砂底上的 Longe 标志，像素路径取自 web/brand/seal.svg
export function paintSeal(image, size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d');
  const g = c.createLinearGradient(0, 0, 0, size);
  g.addColorStop(0, '#c4402a');
  g.addColorStop(1, '#8f2014');
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  if (image) {
    c.imageSmoothingEnabled = false;
    c.drawImage(image, size * 0.1, size * 0.1, size * 0.8, size * 0.8);
  }
  return canvas;
}
