// 螺钿镶的「攒」：碎贝片散在漆面上，跟着滚动一片一片聚拢，拼成这个字。
// 底下几道点螺的山，和 Longe 里漆案的纹样是同一种。
const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
`;
// 贝的颜色：底子是冷白，朝着光的方向变，泛青、泛粉、泛金
const PEARL = `
vec3 pearl(float h,float turn){
  return vec3(.79,.845,.825)+vec3(.165,.10,.135)*cos(6.2832*(h+turn+vec3(.02,.36,.62)));
}`;
const SHARD_V = HEAD + `
layout(location=0) in vec2 aAt;    // 这个角在字里的位置，0 到 1
layout(location=1) in vec2 aMid;   // 这一片的中心
layout(location=2) in vec4 aRand;
layout(location=3) in vec3 aEdge;
uniform vec4 uBox;   // 字框在画布上的左、上、宽、高，像素
uniform vec2 uSize;
uniform float uGather,uT;
out vec2 vAt; out vec3 vEdge; flat out vec4 vRand; out vec2 vPx; flat out float vIn;
void main(){
  float d=aRand.x*.42+distance(aMid,vec2(.1,.9))*.20;
  float k=clamp((uGather-d)/.38,0.,1.); k=1.-pow(1.-k,3.);
  float a=(aRand.y-.5)*9.*(1.-k)+uT*(aRand.z-.5)*.16*(1.-k);
  vec2 q=(aAt-aMid)*uBox.zw*mix(.62+.5*aRand.w,1.,k);
  q=mat2(cos(a),sin(a),-sin(a),cos(a))*q;
  vec2 home=uBox.xy+aMid*uBox.zw;
  vec2 away=vec2(aRand.y*1.24-.12,.16+aRand.w*.98)*uSize+vec2(sin(uT*.23+aRand.x*40.),cos(uT*.19+aRand.z*40.))*7.;
  vec2 at=mix(away,home,k); at.y-=sin(k*3.1416)*uBox.w*.10*(aRand.z-.2);
  vec2 px=at+q;
  gl_Position=vec4(px.x/uSize.x*2.-1.,1.-px.y/uSize.y*2.,0.,1.);
  vAt=aAt; vEdge=aEdge; vRand=aRand; vPx=px; vIn=k;
}`;
const SHARD_F = HEAD + PEARL + `
in vec2 vAt; in vec3 vEdge; flat in vec4 vRand; in vec2 vPx; flat in float vIn; out vec4 o;
uniform sampler2D uMask; uniform vec2 uSize,uLight; uniform float uT;
void main(){
  float m=texture(uMask,vAt).r;
  float a=smoothstep(.42,.58,m); if(a<=.0) discard;
  float e=min(vEdge.x,min(vEdge.y,vEdge.z)); float w=fwidth(e);
  float crack=smoothstep(.010-w*.3,.010+w*1.3,e);
  // 每片贝斜的角度不一样，手一动，亮的就换一片
  vec2 tilt=(vRand.yz-.5)*1.5;
  vec2 to=uLight-vPx/uSize;
  float facing=dot(normalize(vec3(tilt+to*vec2(1.5,1.2),1.)),vec3(0.,0.,1.));
  float glint=pow(clamp(facing,0.,1.),9.);
  vec2 dir=vec2(cos(vRand.x*6.283),sin(vRand.x*6.283));
  float grow=dot(vAt,dir)*13.+sin(dot(vAt,dir.yx*vec2(1.,-1.))*21.+vRand.w*20.)*.32;
  vec3 c=pearl(vRand.w*.34+grow*.15,dot(to,dir)*.62+uT*.008);
  c*=.90+.075*sin(grow*6.2832);
  // 边上刻低了一线
  float up=textureLod(uMask,vAt+vec2(-.004,-.005),2.6).r-textureLod(uMask,vAt+vec2(.004,.005),2.6).r;
  c*=1.-.55*clamp(up,-1.,1.);
  c=c*(.66+.46*glint)+vec3(1.,.985,.96)*pow(glint,4.)*.22;
  a*=mix(.62,1.,vIn)*crack;
  o=vec4(c*a,a);
}`;
const DOT_V = HEAD + `
layout(location=0) in vec4 aD; layout(location=1) in float aS;
uniform vec2 uSize,uLight; uniform float uPx,uT; out float vH,vA;
void main(){
  vec2 at=aD.xy; gl_Position=vec4(at.x*2.-1.,1.-at.y*2.,0.,1.);
  gl_PointSize=max(1.6,aS*uPx);
  float g=exp(-pow((at.x-uLight.x+(aD.z-.5)*.24)*3.4,2.));
  vH=aD.z+uT*.02; vA=aD.w*(.30+.70*g);
}`;
const DOT_F = HEAD + PEARL + `
in float vH,vA; out vec4 o;
void main(){ float r=length(gl_PointCoord*2.-1.); float a=smoothstep(1.,.62,r)*vA; o=vec4(pearl(vH,vA)*a,a); }`;

export const ZAN = 'M503 594Q509 570 515 570Q520 570 542 590L563 608L554 638Q546 668 547 720Q548 795 538 815Q533 824 536 825Q543 827 552 811Q585 760 594 695Q605 630 620 622Q635 613 668 649Q681 663 684 668Q686 674 683 680Q679 690 671 716Q660 762 642 793Q624 823 587 867Q528 932 518 932Q515 932 505 940Q494 951 466 962Q438 973 434 969Q432 967 439 960Q447 952 447 948Q447 944 463 925Q469 920 476 910Q509 870 514 863Q519 856 514 852Q512 850 512 849Q504 841 499 841Q486 841 485 781Q485 738 490 679Q495 619 503 594ZM542 327Q558 315 575 327Q581 334 582 381Q582 429 580 445Q577 461 580 461Q593 461 619 426Q636 406 639 406Q641 407 641 415Q640 423 637 437Q633 450 628 459Q616 486 601 509Q590 523 591 525Q593 526 615 521Q637 517 675 521Q714 525 729 525Q757 527 788 550L801 561L804 672Q805 782 798 798Q792 815 786 820Q765 845 765 850Q765 854 783 862Q801 870 817 882Q832 893 838 893Q844 893 851 904Q858 915 855 944Q853 973 847 980Q845 986 836 992Q826 998 819 999Q811 1001 810 999Q808 994 802 994Q797 994 777 980Q758 965 752 956Q741 942 679 891Q651 868 644 860Q638 853 639 843Q640 834 644 831Q648 829 665 828L689 825L693 795Q697 767 697 678Q698 590 695 578Q692 569 687 568Q683 567 662 567Q608 567 580 586Q566 594 556 589Q546 584 534 561Q521 534 521 522Q521 510 517 499Q512 489 523 459Q534 430 534 382Q534 334 542 327ZM754 12Q759 2 763 1Q766 -1 777 1Q793 3 802 11Q810 15 811 23Q812 30 811 58Q810 97 807 105Q807 107 806 109Q805 111 808 112Q812 112 818 112Q823 112 833 114Q854 114 860 115Q866 117 871 123Q878 134 874 136Q871 139 868 155Q863 171 856 176Q848 181 829 179Q811 177 807 178Q804 179 802 188Q799 204 798 221Q797 239 799 239Q801 240 858 242Q915 244 922 251Q939 265 925 285Q911 305 878 293Q870 291 848 289Q825 286 806 286Q786 286 786 289Q786 292 802 307Q818 322 815 332Q812 341 807 345Q792 358 792 399Q792 430 811 447Q831 465 861 460Q903 455 919 428Q929 413 934 413Q946 413 949 450Q952 486 942 508Q932 529 916 535Q901 541 862 540Q821 538 802 525Q783 511 762 470Q754 455 752 398L750 341L740 359Q730 376 728 389Q725 402 715 416Q705 429 697 446Q667 509 630 509Q617 509 637 472Q678 399 678 376Q678 365 685 348Q692 332 690 322L689 312L678 322Q671 328 666 327Q662 326 647 315Q638 310 629 309Q619 309 588 310Q536 312 523 320Q510 327 522 348Q527 354 526 359Q524 364 518 376Q507 394 507 400Q507 407 488 438Q469 469 469 473Q469 480 436 511Q402 543 383 556Q361 570 353 570Q346 570 346 575Q346 577 339 581Q333 584 330 582Q324 576 363 529Q396 492 438 422Q481 351 475 345Q473 342 460 352Q439 368 432 357Q429 352 424 352Q419 352 373 397Q328 442 324 450Q318 459 314 638L311 747L296 774Q281 800 276 804Q272 807 272 816Q272 824 252 845Q233 866 222 868Q213 870 206 866Q201 862 196 849Q192 836 193 832Q194 828 165 807Q141 789 113 763Q85 736 85 732Q85 717 118 740Q154 764 194 753Q218 748 228 683Q233 651 238 588Q242 526 240 523Q238 521 232 528Q205 553 199 553Q193 553 144 601Q124 618 111 622Q97 626 81 615Q59 601 52 582Q46 563 60 551L82 531Q122 497 142 486Q155 480 201 450L245 420V387Q245 356 250 328Q255 300 253 293Q251 288 242 291Q232 293 221 305Q205 323 188 315Q170 308 166 280Q164 262 170 255Q185 243 244 221Q257 217 260 209Q263 201 266 163Q273 64 310 64Q323 64 327 77Q331 90 333 135L336 192L347 193Q361 193 367 202Q373 211 375 235Q377 261 372 269Q367 278 348 278Q337 278 334 285Q330 292 327 333Q324 357 329 357Q334 357 362 336Q406 304 420 304Q430 304 451 293Q472 283 500 274Q524 265 531 259Q538 253 540 235Q543 220 541 219Q540 217 532 218Q521 220 516 215Q509 207 503 211Q497 214 486 230Q456 277 419 296Q406 302 402 303Q399 303 393 297Q381 284 407 237Q443 177 460 126Q470 97 479 92Q487 87 502 104L529 132L543 147L547 135Q552 123 550 93Q547 62 553 37Q558 12 566 9Q575 6 592 23Q604 34 606 42Q608 49 611 84L613 129L630 132Q645 135 652 142Q656 146 656 150Q656 153 651 166Q641 185 635 193Q628 200 621 196Q612 194 608 206Q604 217 599 219Q594 221 594 235Q594 256 625 256Q638 256 648 266L655 276L689 263Q713 253 719 249Q725 244 734 229Q738 218 740 212Q742 205 742 201Q742 197 741 196Q739 195 735 195Q726 195 721 188Q715 181 712 183Q709 184 709 191Q709 204 689 228Q669 252 660 252Q654 252 651 249Q649 245 649 236Q650 227 653 214Q655 202 662 182Q678 133 679 123Q680 112 686 110Q691 107 704 114Q716 121 720 128Q724 135 736 133L748 130V78Q748 25 754 12ZM766 313 778 291H762Q745 291 737 297Q733 302 733 304Q733 306 739 313Q748 325 748 329Q748 347 766 313Z';

export function nacre(section, box) {
  const still = document.documentElement.classList.contains('still');
  const canvas = document.createElement('canvas');
  canvas.className = 'nacre';
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true });
  if (!gl) {
    // 没有 WebGL2：直接画出这个字
    box.innerHTML = `<svg viewBox="-40 -40 1080 1080" aria-hidden="true"><path d="${ZAN}" fill="#cfdcd6"/></svg>`;
    return;
  }
  section.prepend(canvas);

  const link = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    const known = {};
    return { p, at: (name) => (known[name] ??= gl.getUniformLocation(p, name)) };
  };
  const shard = link(SHARD_V, SHARD_F);
  const dots = link(DOT_V, DOT_F);

  // 字的轮廓
  const N = 1024;
  const ink = document.createElement('canvas');
  ink.width = ink.height = N;
  const c = ink.getContext('2d', { willReadFrequently: true });
  c.fillRect(0, 0, N, N);
  c.fillStyle = '#fff';
  c.setTransform(N / 1080, 0, 0, N / 1080, (40 * N) / 1080, (40 * N) / 1080);
  c.fill(new Path2D(ZAN));
  const seen = c.getImageData(0, 0, N, N).data;
  const mask = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, mask);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, ink);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  // 碎片：打乱的方格，有的再斜切一刀。压不到笔画的不要
  let seed = 20261230;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const G = 21;
  const corner = Array.from({ length: (G + 1) ** 2 }, (_, i) => {
    const x = i % (G + 1);
    const y = Math.floor(i / (G + 1));
    return [(x + (random() - 0.5) * 0.74) / G, (y + (random() - 0.5) * 0.74) / G];
  });
  const covers = (points) => {
    for (let k = 0; k < 60; k++) {
      let a = random();
      let b = random();
      if (a + b > 1) [a, b] = [1 - a, 1 - b];
      const [p, q, r] = points;
      const x = p[0] + (q[0] - p[0]) * a + (r[0] - p[0]) * b;
      const y = p[1] + (q[1] - p[1]) * a + (r[1] - p[1]) * b;
      if (x > 0 && y > 0 && x < 1 && y < 1 && seen[(Math.floor(y * N) * N + Math.floor(x * N)) * 4] > 100) return true;
    }
    return false;
  };
  const data = [];
  const piece = (triangles) => {
    if (!triangles.some(([points]) => covers(points))) return;
    const all = triangles.flatMap(([points]) => points);
    const mid = [0, 1].map((d) => all.reduce((s, v) => s + v[d], 0) / all.length);
    const rand = [random(), random(), random(), random()];
    for (const [points, edges] of triangles) points.forEach((v, k) => data.push(...v, ...mid, ...rand, ...edges[k]));
  };
  const plain = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const open = [[1, 1, 0], [0, 2, 0], [0, 1, 1]]; // 对角那条边不是裂缝
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const at = (i, j) => corner[(y + j) * (G + 1) + x + i];
      const [a, b, d, e] = [at(0, 0), at(1, 0), at(1, 1), at(0, 1)];
      const roll = random();
      if (roll < 0.36) piece([[[a, b, d], open], [[a, e, d], open]]);
      else if (roll < 0.68) {
        piece([[[a, b, d], plain]]);
        piece([[[a, d, e], plain]]);
      } else {
        piece([[[a, b, e], plain]]);
        piece([[[b, d, e], plain]]);
      }
    }
  }
  const buffer = (list, layout) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW);
    const stride = layout.reduce((s, n) => s + n, 0) * 4;
    let off = 0;
    layout.forEach((n, i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, off);
      off += n * 4;
    });
    return { vao, n: (list.length * 4) / stride };
  };
  const shards = buffer(data, [2, 2, 4, 3]);

  // 点螺的山：四道，越近越低越亮
  const far = [];
  const hills = [[0.79, 0.075, 1.9, 0.4], [0.845, 0.06, 2.7, 2.1], [0.895, 0.05, 2.2, 4.4], [0.945, 0.035, 3.4, 5.3]];
  hills.forEach(([base, high, f, o], k) => {
    const n = 190;
    for (let i = 0; i <= n; i++) {
      const x = i / n + (random() - 0.5) * 0.0012;
      const s = Math.sin(x * f * 6.283 + o) * 0.5 + Math.sin(x * f * 13.9 + o * 2.3) * 0.28 + Math.sin(x * f * 27 + o) * 0.1;
      far.push(x, base - high * (s + 0.4), random(), 0.34 + k * 0.16, 2 + k * 0.45 + random());
    }
  });
  for (let i = 0; i < 90; i++) far.push(random(), 0.02 + random() * 0.76, random(), 0.25 + random() * 0.3, 1.4 + random() * 1.4);
  const specks = buffer(far, [4, 1]);
  gl.bindVertexArray(null);

  let light = [0.32, 0.2];
  let aim = [...light];
  let ratio = 1;
  let visible = false;
  let gathered = still ? 1 : 0;
  let running = false;
  let start = 0;
  function size() {
    ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(5e6 / Math.max(1, section.offsetWidth * section.offsetHeight)));
    canvas.width = Math.round(section.offsetWidth * ratio);
    canvas.height = Math.round(section.offsetHeight * ratio);
    draw(performance.now());
  }
  function draw(now) {
    const w = canvas.width;
    const h = canvas.height;
    const s = section.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const t = still ? 0 : (now - start) / 1000;
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(dots.p);
    gl.uniform2f(dots.at('uSize'), w, h);
    gl.uniform2f(dots.at('uLight'), ...light);
    gl.uniform1f(dots.at('uPx'), ratio);
    gl.uniform1f(dots.at('uT'), t);
    gl.bindVertexArray(specks.vao);
    gl.drawArrays(gl.POINTS, 0, specks.n);
    gl.useProgram(shard.p);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, mask);
    gl.uniform1i(shard.at('uMask'), 0);
    gl.uniform4f(shard.at('uBox'), (b.left - s.left) * ratio, (b.top - s.top) * ratio, b.width * ratio, b.height * ratio);
    gl.uniform2f(shard.at('uSize'), w, h);
    gl.uniform2f(shard.at('uLight'), ...light);
    gl.uniform1f(shard.at('uGather'), gathered);
    gl.uniform1f(shard.at('uT'), t);
    gl.bindVertexArray(shards.vao);
    gl.drawArrays(gl.TRIANGLES, 0, shards.n);
  }
  // 字框的中线走到屏幕中间时，刚好拼完
  function reach() {
    const b = box.getBoundingClientRect();
    return Math.min(1, Math.max(0, (innerHeight * 1.12 - (b.top + b.height / 2)) / (innerHeight * 0.6)));
  }
  function frame(now) {
    if (!visible || still) {
      running = false;
      return;
    }
    requestAnimationFrame(frame);
    gathered += (reach() - gathered) * 0.09;
    light[0] += (aim[0] - light[0]) * 0.06;
    light[1] += (aim[1] - light[1]) * 0.06;
    draw(now);
  }
  section.addEventListener('pointermove', (e) => {
    const s = section.getBoundingClientRect();
    aim = [(e.clientX - s.left) / s.width, (e.clientY - s.top) / s.height];
  }, { passive: true });
  addEventListener('scroll', () => {
    // 没有鼠标时，光跟着滚动走
    if (matchMedia('(hover: none)').matches) aim = [0.2 + reach() * 0.6, 0.15 + 0.3 * Math.sin(scrollY / 160)];
  }, { passive: true });
  new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible && !running && !still) {
      running = true;
      requestAnimationFrame(frame);
    }
  }, { rootMargin: '10% 0px' }).observe(section);
  start = performance.now();
  new ResizeObserver(size).observe(section);
  size();
  canvas.addEventListener('webglcontextlost', () => canvas.remove());
}
