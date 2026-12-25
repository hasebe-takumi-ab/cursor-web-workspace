(function () {
  'use strict';
  const PAGES = [
    ['top', '#top', 'TOP'],
    ['profile', '#member', 'PROFILE'],
    ['live', '#next', 'LIVE'],
    ['discography', '#growth', 'DISCOGRAPHY'],
    ['news', '#news', 'NEWS'],
    ['youtube', '#youtube', 'YOUTUBE']
  ];
  const page = document.body.dataset.page || 'top';
  if (/[?&]clean(?:&|$)/.test(location.search)) document.documentElement.classList.add('clean');

  const header = document.createElement('header');
  header.className = 'site';
  header.innerHTML = `<a class="logo" href="index.html">DELICIOUS<b>×</b>SPY</a>
    <nav class="pc">${PAGES.map(p => `<a href="${p[1]}" class="${p[0] === page ? 'cur' : ''}">${p[2]}</a>`).join('')}<a class="cta" href="#next">LIVEへ</a></nav>
    <button class="burger" type="button" aria-label="メニュー">☰</button>`;
  const drawer = document.createElement('div');
  drawer.className = 'drawer';
  drawer.id = 'drawer';
  drawer.innerHTML = PAGES.map(p => `<a href="${p[1]}">${p[2]}</a>`).join('');
  document.body.prepend(drawer);
  document.body.prepend(header);

  const blocks = document.createElement('div');
  blocks.className = 'blocks';
  blocks.setAttribute('aria-hidden', 'true');
  blocks.innerHTML = '<i></i><i></i>';
  document.body.prepend(blocks);

  const footer = document.createElement('footer');
  footer.innerHTML = `<div class="wrap"><div class="logo">DELICIOUS<b>×</b>SPY</div><p>© DELICIOUS×SPY / ART of SOUND entertainment.JAPAN ／ 案5 TOP オレンジ（色違い）</p></div>`;
  document.body.appendChild(footer);

  const nav = document.createElement('div');
  nav.className = 'r5n';
  nav.innerHTML = '<span>案5 オレンジ</span>' + PAGES.map(p => `<a href="${p[1]}" class="${p[0] === page ? 'cur' : ''}">${p[2]}</a>`).join('') + '<a href="../renewal5/index.html">元の案5</a><a href="../direction/index.html">一覧</a>';
  document.body.appendChild(nav);

  header.querySelector('.burger').addEventListener('click', () => drawer.classList.toggle('open'));
  drawer.querySelectorAll('a').forEach(a => a.addEventListener('click', () => drawer.classList.remove('open')));
  document.addEventListener('keydown', e => {
    if (e.key === 'h' || e.key === 'H') document.documentElement.classList.toggle('clean');
  });

  document.querySelectorAll('[data-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.filter;
      document.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('on', b === btn));
      document.querySelectorAll('[data-kind]').forEach(card => {
        card.hidden = kind !== 'all' && card.dataset.kind !== kind;
      });
    });
  });

  (function paintSplat() {
    const canvas = document.createElement('canvas');
    canvas.className = 'paint-fx';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    const COLORS = ['#FF2D55', '#FFE500', '#2D5BFF', '#FF5CA8', '#00C2B8', '#FF7A1A', '#7C4DFF', '#3DDC84'];
    const splats = [];
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let raf = 0;

    function resize() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      canvas.width = Math.round(innerWidth * dpr);
      canvas.height = Math.round(innerHeight * dpr);
      canvas.style.width = innerWidth + 'px';
      canvas.style.height = innerHeight + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    addEventListener('resize', resize);

    function blob(cx, cy, r, lobes, seed) {
      const pts = [];
      for (let i = 0; i < lobes; i++) {
        const a = (i / lobes) * Math.PI * 2;
        const wobble = 0.68 + 0.28 * Math.sin(seed + i * 1.7) + 0.16 * Math.cos(seed * 1.35 + i * 2.4);
        pts.push([cx + Math.cos(a) * r * wobble, cy + Math.sin(a) * r * wobble * 0.88]);
      }
      ctx.beginPath();
      ctx.moveTo((pts[0][0] + pts[lobes - 1][0]) / 2, (pts[0][1] + pts[lobes - 1][1]) / 2);
      for (let i = 0; i < lobes; i++) {
        const cur = pts[i];
        const next = pts[(i + 1) % lobes];
        ctx.quadraticCurveTo(cur[0], cur[1], (cur[0] + next[0]) / 2, (cur[1] + next[1]) / 2);
      }
      ctx.closePath();
    }

    function pickColors() {
      const pool = COLORS.slice();
      const out = [];
      while (out.length < 4 && pool.length) {
        out.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      }
      return out;
    }

    function spawn(x, y) {
      const colors = pickColors();
      const blobs = colors.slice(0, 3).map((color, i) => ({
        color,
        x: (i - 1) * (8 + Math.random() * 6),
        y: (Math.random() - 0.5) * 12,
        r: 32 + Math.random() * 16,
        seed: Math.random() * 14,
        lobes: 12 + Math.floor(Math.random() * 4)
      }));
      const drops = [];
      const n = 12 + Math.floor(Math.random() * 6);
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2;
        const dist = 38 + Math.random() * 70;
        drops.push({
          x: Math.cos(a) * dist,
          y: Math.sin(a) * dist * 0.9,
          r: 3.4 + Math.random() * 8,
          stretch: 1.05 + Math.random() * 0.28,
          angle: a,
          color: colors[i % colors.length]
        });
      }
      splats.push({
        x, y, colors, blobs, drops,
        drip: 14 + Math.random() * 12,
        born: performance.now(),
        life: reduce ? 320 : 980
      });
      if (!raf) raf = requestAnimationFrame(tick);
    }

    function tick(now) {
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (let i = splats.length - 1; i >= 0; i--) {
        const s = splats[i];
        const t = (now - s.born) / s.life;
        if (t >= 1) {
          splats.splice(i, 1);
          continue;
        }
        const pop = Math.min(1, t / 0.12);
        const ease = 1 - Math.pow(1 - pop, 3);
        const squash = t < 0.12 ? 1.18 - 0.18 * (t / 0.12) : 1;
        const scale = (0.22 + 0.88 * ease) * squash;
        const fade = t < 0.52 ? 1 : 1 - (t - 0.52) / 0.48;
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.scale(scale, scale / squash);
        s.blobs.forEach((b, idx) => {
          ctx.globalAlpha = (idx === 0 ? 0.28 : 0.2) * fade;
          ctx.fillStyle = b.color;
          blob(b.x + 2, b.y + 4, b.r * 1.06, b.lobes, b.seed);
          ctx.fill();
          ctx.globalAlpha = 0.92 * fade;
          blob(b.x, b.y, b.r, b.lobes, b.seed);
          ctx.fill();
        });
        ctx.globalAlpha = 0.28 * fade;
        ctx.fillStyle = '#fff';
        blob(-10, -12, 16, 8, 2.4);
        ctx.fill();
        ctx.globalAlpha = 0.92 * fade;
        ctx.fillStyle = s.colors[0];
        ctx.beginPath();
        ctx.ellipse(8, 34 + s.drip * 0.45 * ease, 5.2, Math.max(6, s.drip * ease), 0.1, 0, Math.PI * 2);
        ctx.fill();
        s.drops.forEach(d => {
          ctx.save();
          ctx.globalAlpha = 0.94 * fade;
          ctx.fillStyle = d.color;
          ctx.translate(d.x * ease, d.y * ease);
          ctx.rotate(d.angle);
          ctx.beginPath();
          ctx.ellipse(0, 0, d.r * d.stretch, d.r * 0.78, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        });
        ctx.restore();
      }
      raf = splats.length ? requestAnimationFrame(tick) : 0;
    }

    addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      spawn(e.clientX, e.clientY);
    }, { passive: true });
  })();
})();
