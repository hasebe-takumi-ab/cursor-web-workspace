/* =====================================================
   DELICIOUS×SPY HP刷新 トンマナ5案モック 共通ロジック
   - 5案とも「同じ中身（機能）」を、まったく違う見た目で出すための共通部品
   - 予約ウィジェット / メンバー写真3枚ギャラリー / カウントダウン / 予約バー / スケジュール
   ※ 検証用ファイル。本番コードとは無関係です
   ===================================================== */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const DS = (window.DS = { $, $$ });
  const U = 'https://delicious-spy.com/wp-content/uploads/';
  const yen = n => '¥' + n.toLocaleString('en-US');
  DS.yen = yen;
  DS.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- データ ---------- */
  DS.LIVE = {
    title: 'FIFTEEN OVER TEN',
    sub: 'KAGURA 15th Birthday & 10th Anniversary Live',
    presenter: 'DELICIOUS×SPY presents',
    start: '2026-12-12T17:15:00+09:00',
    dateLabel: '2026.12.12', dow: 'SAT', short: '12.12 SAT',
    venue: 'navey floor AKASAKA', area: '赤坂',
    open: '16:45', startT: '17:15',
    prices: { adv: 3500, student: 2000, door: 4000 },
    drink: 700,
    form: 'https://forms.gle/2fsgobsVGWfqhfrN8',
    flyer: U + '2026/10/12.12%E7%94%9F%E8%AA%95%E3%83%95%E3%83%A9%E3%82%A4%E3%83%A4%E3%83%BC-scaled.png'
  };
  DS.PHOTO = {
    band: U + '2026/04/20260405_AKASAKA.jpeg',
    live1: U + '2026/06/20260628_akasaka-scaled.jpg',
    live2: U + '2025/10/DSC_7037_Original-scaled.jpeg',
    van: U + '2026/03/%E3%83%A9%E3%82%A4%E3%83%96%E7%B5%82%E3%82%8F%E3%82%8A.jpg'
  };
  DS.MEMBERS = [
    { name: '池田 華桜', en: 'KAOU IKEDA', part: 'Vo.', full: 'VOCAL',
      photos: [U + '2025/06/IMG_5812.jpg', U + '2025/06/566248715737105016.jpg', U + '2025/06/LINE_ALBUM_%E7%B4%A0%E6%9D%90_250415_2.jpg'] },
    { name: '富井 龍介', en: 'RYUSUKE TOMII', part: 'Gt.', full: 'GUITAR',
      photos: [U + '2025/06/img_2106-2.jpg', U + '2025/06/566241669138874936.jpg', null] },
    { name: 'HIRO', en: 'HIRO', part: 'Ba.', full: 'BASS',
      photos: [U + '2025/06/%E3%81%B2%E3%82%8D%E3%82%86%E3%81%8D.jpg', U + '2025/06/566539700844888160.jpg', null] },
    { name: 'HiKaRu', en: 'HIKARU', part: 'Dr.', full: 'DRUMS',
      photos: [U + '2025/08/HiKaRu%E3%82%A2%E3%83%BC%E3%83%86%E3%82%A3%E3%82%B9%E3%83%88%E5%86%99%E7%9C%9FGemRockJam.png', U + '2025/06/IMG_3341-1.jpg', null] }
  ];
  DS.SONGS = [
    ['スタートライン', '3rd Single'], ['ミルキーウエイ', '2nd Single'], ['メッセージ', '1st Single'],
    ['トライ！！', '1st Album「作戦会議vol.1」'], ['CHILL', '1st Album「作戦会議vol.1」'],
    ['優しくしてね', '1st Album「作戦会議vol.1」'], ['おしえて。', '1st Album「作戦会議vol.1」'], ['エトワール', '1st Album「作戦会議vol.1」']
  ];
  DS.SCHEDULE = {
    up: [
      { dt: '2026.12.12', dow: 'SAT', title: 'FIFTEEN OVER TEN', venue: 'navey floor AKASAKA', go: '予約する →', href: '#reserve' },
      { dt: '2027.03.13', dow: 'SAT', title: '2nd ANNIVERSARY Fan Meeting', venue: '西川口Galaxy ／ 詳細は続報', go: 'INFO →', href: '#' }
    ],
    past: [
      { dt: '2026.11.15', dow: 'SUN', title: 'Synesthesia Canvas Vol.1 KASHIWA THUMBUP PRE', venue: '柏ThumbUp', go: 'DONE', href: '#' },
      { dt: '2026.10.25', dow: 'SUN', title: 'RESPECT 89-19 Vol.1', venue: 'navey floor AKASAKA', go: '満員御礼', href: '#' }
    ]
  };

  /* ---------- 共通CSS（仕組みだけ。見た目は各案が上書き） ---------- */
  const base = document.createElement('style');
  base.textContent = `
.reveal{opacity:0;transform:translateY(26px);transition:opacity .8s cubic-bezier(.2,.7,.2,1),transform .8s cubic-bezier(.2,.7,.2,1)}
.reveal.in{opacity:1;transform:none}
html.static .reveal{opacity:1;transform:none}
.mg-gal{position:relative;overflow:hidden;cursor:pointer;user-select:none;-webkit-user-select:none;touch-action:pan-y;aspect-ratio:3/4}
.mg-gal img,.mg-gal .mg-ph{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;transition:opacity .45s,transform .7s;pointer-events:none}
.mg-gal .on{opacity:1}
.mg-ph{display:grid;place-items:center;text-align:center}
.mg-ph small{display:block;font-size:.7em;opacity:.8}
.mg-dots{display:flex;gap:6px}
.mg-dots i{flex:1;height:5px;background:rgba(128,128,128,.4);cursor:pointer;transition:.2s}
.mg-dots i.on{background:currentColor}
.mg-hint,.mg-count{position:absolute;z-index:3;pointer-events:none}
.mg-hint{right:8px;bottom:8px}.mg-count{left:8px;top:8px}
.rv{position:relative}
.rv input[type=radio]{position:absolute;opacity:0;pointer-events:none}
.rv-types{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.rv-t{cursor:pointer;display:block;position:relative}
.rv-qty{display:flex;align-items:center;gap:12px}
.rv-qty button{cursor:pointer;font:inherit}
.rv-act{display:grid;gap:10px}
.rv-btn{cursor:pointer;display:inline-flex;justify-content:center;align-items:center;text-align:center;font:inherit;text-decoration:none}
.rv-share[hidden]{display:none}
.rv-share{display:flex;flex-wrap:wrap;gap:8px}
.rv-toast{position:absolute;left:50%;bottom:-6px;transform:translate(-50%,20px);opacity:0;pointer-events:none;transition:.3s;white-space:nowrap;z-index:5}
.rv-toast.show{opacity:1;transform:translate(-50%,0)}
.sc-list{display:grid}
.sc-list.hide{display:none}
.stk{position:fixed;z-index:80;display:flex;align-items:center;gap:12px;transform:translateY(150%);transition:transform .4s cubic-bezier(.2,.7,.2,1)}
.stk.show{transform:none}
.dsn{position:fixed;left:10px;bottom:10px;z-index:300;display:flex;gap:4px;align-items:center;font:700 11px/1 ui-monospace,Menlo,monospace;background:rgba(20,20,20,.88);color:#fff;padding:6px 8px;border-radius:99px;box-shadow:0 4px 16px rgba(0,0,0,.35);backdrop-filter:blur(6px)}
.dsn a{color:#fff;text-decoration:none;padding:4px 8px;border-radius:99px;opacity:.7}
.dsn a:hover{opacity:1;background:rgba(255,255,255,.18)}
.dsn a.cur{background:#fff;color:#111;opacity:1}
.dsn span{opacity:.6;padding:0 4px}
html.clean .dsn{display:none}
@media(max-width:760px){.dsn{bottom:auto;top:auto;left:6px;bottom:78px;font-size:10px}}
@media(prefers-reduced-motion:reduce){.reveal{opacity:1;transform:none}}
`;
  document.head.insertBefore(base, document.head.firstChild);

  /* ---------- 音 ---------- */
  let ctx;
  DS.tone = (f, type = 'triangle', dur = 0.4, vol = 0.12, delay = 0) => {
    try {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + delay;
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur + 0.05);
    } catch (e) { /* 音が出せない環境は無視 */ }
  };
  DS.melody = (notes, type = 'triangle', step = 0.12, dur = 0.2, vol = 0.1) =>
    notes.forEach((f, i) => f && DS.tone(f, type, dur, vol, i * step));

  /* ---------- カウントダウン ---------- */
  DS.countdown = function () {
    const t = new Date(DS.LIVE.start), pad = n => String(n).padStart(2, '0');
    const set = (k, v) => $$('[data-cd="' + k + '"]').forEach(e => (e.textContent = v));
    const tick = () => {
      let d = t - new Date();
      if (d <= 0) { ['D', 'H', 'M', 'S'].forEach(k => set(k, '00')); $$('[data-cd-label]').forEach(e => (e.textContent = 'LIVE DAY!')); return; }
      const days = Math.floor(d / 864e5); d %= 864e5;
      const h = Math.floor(d / 36e5); d %= 36e5;
      set('D', pad(days)); set('H', pad(h)); set('M', pad(Math.floor(d / 6e4))); set('S', pad(Math.floor((d % 6e4) / 1e3)));
    };
    tick(); setInterval(tick, 1000);
  };

  /* ---------- メンバー（写真3枚ずつ） ---------- */
  DS.members = function (mount, tpl) {
    const host = typeof mount === 'string' ? $(mount) : mount;
    if (!host) return;
    const dflt = (m, gal) => `${gal}<div class="mg-part">${m.part}</div><h3 class="mg-name">${m.name}</h3><div class="mg-en">${m.en}</div>`;
    DS.MEMBERS.forEach((m, mi) => {
      const a = document.createElement('article');
      a.className = 'mg reveal';
      const imgs = m.photos.map((p, i) => p
        ? `<img src="${p}" alt="${m.name} 写真${i + 1}" loading="lazy" class="${i ? '' : 'on'}">`
        : `<div class="mg-ph ${i ? '' : 'on'}"><span>PHOTO ${i + 1}<small>撮影予定（仮）</small></span></div>`).join('');
      const gal = `<div class="mg-gal" tabindex="0" role="group" aria-label="${m.name}の写真 全3枚">${imgs}<span class="mg-count">1/3</span><span class="mg-hint">TAP ▶</span></div><div class="mg-dots"><i class="on"></i><i></i><i></i></div>`;
      a.innerHTML = (tpl || dflt)(m, gal, mi);
      host.appendChild(a);
      const g = $('.mg-gal', a), dots = $$('.mg-dots i', a), cnt = $('.mg-count', a);
      const slides = () => $$('.mg-gal > img, .mg-gal > .mg-ph', a);
      $$('img', g).forEach(img => img.addEventListener('error', () => {
        const d = document.createElement('div');
        d.className = 'mg-ph' + (img.classList.contains('on') ? ' on' : '');
        d.innerHTML = '<span>PHOTO<small>準備中</small></span>';
        img.replaceWith(d);
      }));
      let idx = 0, sx = null;
      const show = n => {
        idx = (n + 3) % 3;
        slides().forEach((el, i) => el.classList.toggle('on', i === idx));
        dots.forEach((d, i) => d.classList.toggle('on', i === idx));
        if (cnt) cnt.textContent = (idx + 1) + '/3';
        const h = $('.mg-hint', g); if (h) h.remove();
        a.dispatchEvent(new CustomEvent('mgchange', { detail: idx }));
      };
      g.addEventListener('pointerdown', e => (sx = e.clientX));
      g.addEventListener('pointerup', e => {
        if (sx === null) return;
        const dx = e.clientX - sx; sx = null;
        if (Math.abs(dx) > 40) show(idx + (dx < 0 ? 1 : -1));
        else { const r = g.getBoundingClientRect(); show(idx + (e.clientX - r.left < r.width * 0.35 ? -1 : 1)); }
      });
      g.addEventListener('keydown', e => {
        if (e.key === 'ArrowRight') show(idx + 1);
        if (e.key === 'ArrowLeft') show(idx - 1);
      });
      dots.forEach((d, i) => (d.onclick = () => show(i)));
    });
  };

  /* ---------- 予約ウィジェット（券種→人数→確認→フォームへ） ---------- */
  DS.reserve = function (mount) {
    const host = typeof mount === 'string' ? $(mount) : mount;
    if (!host) return;
    const L = DS.LIVE;
    host.innerHTML = `
<div class="rv">
  <div class="rv-head"><b>かんたん予約</b><span>所要 約1分・スマホでOK</span></div>
  <div class="rv-block"><div class="rv-lbl"><i>1</i>チケットを選ぶ</div>
    <div class="rv-types">
      <label class="rv-t on"><input type="radio" name="rvt" value="adv" checked><span class="rv-tn">前売</span><b>${yen(L.prices.adv)}</b><em>ADV</em></label>
      <label class="rv-t"><input type="radio" name="rvt" value="student"><span class="rv-tn">学生</span><b>${yen(L.prices.student)}</b><em>学生証を提示</em></label>
    </div></div>
  <div class="rv-block"><div class="rv-lbl"><i>2</i>人数</div>
    <div class="rv-qty"><button type="button" data-q="-1" aria-label="人数を減らす">−</button><output id="rvQ">1</output><button type="button" data-q="1" aria-label="人数を増やす">＋</button><span>名</span></div></div>
  <div class="rv-block"><div class="rv-lbl"><i>3</i>お支払いの目安</div>
    <div class="rv-sum">
      <div class="rv-line"><span id="rvL1"></span><b id="rvP1"></b></div>
      <div class="rv-line"><span id="rvL2"></span><b id="rvP2"></b></div>
      <div class="rv-total"><span>当日の合計</span><b id="rvT"></b></div>
    </div></div>
  <div class="rv-act">
    <a class="rv-btn primary" href="${L.form}" target="_blank" rel="noopener">この内容で予約フォームへ →</a>
    <button type="button" class="rv-btn" data-act="copy">📋 予約内容をコピー</button>
    <button type="button" class="rv-btn" data-act="cal">📅 カレンダーに入れる</button>
    <button type="button" class="rv-btn" data-act="share">💬 友達を誘う</button>
  </div>
  <div class="rv-share" hidden>
    <a class="rv-btn" data-s="line" target="_blank" rel="noopener">LINEで送る</a>
    <a class="rv-btn" data-s="x" target="_blank" rel="noopener">Xでポスト</a>
    <button type="button" class="rv-btn" data-act="url">URLをコピー</button>
  </div>
  <p class="rv-note">※ フォームに入力するのは「お名前・券種・人数」だけ。お支払いは当日会場で（※文言は仮）</p>
  <div class="rv-toast" role="status"></div>
</div>`;
    const st = { type: 'adv', qty: 1 };
    const toast = $('.rv-toast', host);
    const say = msg => { toast.textContent = msg; toast.classList.add('show'); clearTimeout(say.t); say.t = setTimeout(() => toast.classList.remove('show'), 2200); };
    const upd = () => {
      const p = L.prices[st.type], nm = st.type === 'adv' ? '前売' : '学生';
      $('#rvQ', host).textContent = st.qty;
      $('#rvL1', host).textContent = `${nm} ${yen(p)} × ${st.qty}`; $('#rvP1', host).textContent = yen(p * st.qty);
      $('#rvL2', host).textContent = `ドリンク代 ${yen(L.drink)} × ${st.qty}`; $('#rvP2', host).textContent = yen(L.drink * st.qty);
      $('#rvT', host).textContent = yen((p + L.drink) * st.qty);
      $$('.rv-t', host).forEach(l => l.classList.toggle('on', $('input', l).checked));
    };
    $$('input[name=rvt]', host).forEach(r => r.addEventListener('change', () => { st.type = r.value; upd(); DS.tone(660, 'triangle', .12, .08); }));
    $$('[data-q]', host).forEach(b => b.addEventListener('click', () => { st.qty = Math.min(10, Math.max(1, st.qty + +b.dataset.q)); upd(); DS.tone(b.dataset.q > 0 ? 784 : 587, 'triangle', .1, .08); }));
    const memo = () => `【予約】${L.title} ${L.dateLabel.slice(5).replace('.', '/')}(土)\n券種：${st.type === 'adv' ? '前売' : '学生'}／人数：${st.qty}名\nお名前：`;
    const copy = async (txt, ok) => {
      try { await navigator.clipboard.writeText(txt); }
      catch (e) { const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); } catch (_) { } t.remove(); }
      say(ok);
    };
    const shareText = `${L.dateLabel.slice(5).replace('.', '/')}(土) DELICIOUS×SPY「${L.title}」@${L.area} ${L.venue} 一緒に行こう！`;
    $('[data-s=line]', host).href = 'https://line.me/R/msg/text/?' + encodeURIComponent(shareText + ' ' + location.href);
    $('[data-s=x]', host).href = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(shareText) + '&url=' + encodeURIComponent(location.href);
    host.addEventListener('click', e => {
      const b = e.target.closest('[data-act]'); if (!b) return;
      const a = b.dataset.act;
      if (a === 'copy') copy(memo(), 'コピーしました。フォームに貼ってね');
      if (a === 'url') copy(location.href, 'URLをコピーしました');
      if (a === 'share') {
        if (navigator.share) navigator.share({ title: L.title, text: shareText, url: location.href }).catch(() => { });
        else { const s = $('.rv-share', host); s.hidden = !s.hidden; }
      }
      if (a === 'cal') {
        const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DELICIOUS×SPY//JP', 'BEGIN:VEVENT', 'UID:ds-20261212@delicious-spy.com',
          'DTSTAMP:20260101T000000Z', 'DTSTART:20261212T074500Z', 'DTEND:20261212T113000Z',
          `SUMMARY:DELICIOUS×SPY ${L.title}`, `LOCATION:${L.venue}`,
          `DESCRIPTION:OPEN ${L.open} / START ${L.startT}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
        const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
        const link = document.createElement('a'); link.href = url; link.download = 'delicious-spy-1212.ics';
        document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 500);
        say('カレンダーに追加するファイルを保存しました');
      }
      DS.tone(880, 'triangle', .15, .08);
    });
    upd();
  };

  /* ---------- スケジュール ---------- */
  DS.schedule = function (mount) {
    const host = typeof mount === 'string' ? $(mount) : mount;
    if (!host) return;
    const rows = list => list.map(r => `<a class="sc-row ${r.go === 'DONE' || r.go === '満員御礼' ? 'past' : ''}" href="${r.href}"><span class="sc-dt">${r.dt}<small>${r.dow}</small></span><span class="sc-tt"><b>${r.title}</b><em>@${r.venue}</em></span><span class="sc-go">${r.go}</span></a>`).join('');
    host.innerHTML = `<div class="sc"><div class="sc-tabs"><button type="button" class="on" data-t="up">これから</button><button type="button" data-t="past">これまで</button></div>
      <div class="sc-list" data-l="up">${rows(DS.SCHEDULE.up)}</div><div class="sc-list hide" data-l="past">${rows(DS.SCHEDULE.past)}</div></div>`;
    $$('.sc-tabs button', host).forEach(b => b.addEventListener('click', () => {
      $$('.sc-tabs button', host).forEach(x => x.classList.toggle('on', x === b));
      $$('.sc-list', host).forEach(l => l.classList.toggle('hide', l.dataset.l !== b.dataset.t));
    }));
  };

  /* ---------- 追従予約バー ---------- */
  DS.sticky = function (cls) {
    const L = DS.LIVE, s = document.createElement('div');
    s.className = 'stk' + (cls ? ' ' + cls : '');
    s.innerHTML = `<div class="stk-t"><b>${L.short} ${L.area}</b><span>前売 ${yen(L.prices.adv)} ／ 学生 ${yen(L.prices.student)}</span></div><a class="stk-b" href="#reserve">予約する</a>`;
    document.body.appendChild(s);
    const f = { hero: 1, rv: 0 }, upd = () => s.classList.toggle('show', !f.hero && !f.rv);
    const hero = $('#hero'), rv = $('#reserve');
    if (hero) new IntersectionObserver(es => { es.forEach(e => (f.hero = e.isIntersecting ? 1 : 0)); upd(); }, { threshold: 0.15 }).observe(hero);
    if (rv) new IntersectionObserver(es => { es.forEach(e => (f.rv = e.isIntersecting ? 1 : 0)); upd(); }, { threshold: 0.2 }).observe(rv);
  };

  /* ---------- reveal / モックナビ ---------- */
  DS.reveal = function () {
    if (/[?&]static/.test(location.search)) document.documentElement.classList.add('static');
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.08 });
    const obs = () => $$('.reveal:not(.in)').forEach(el => io.observe(el));
    obs(); setTimeout(obs, 400);
  };
  DS.nav = function (cur) {
    const n = document.createElement('div'); n.className = 'dsn';
    n.innerHTML = '<span>MOCK</span>' + ['A', 'B', 'C', 'D', 'E'].map(k => `<a href="${k}_${{ A: 'neo_y2k_chrome', B: 'live_flyer', C: 'gadget_ui', D: 'pop_magazine', E: 'quiet_heisei' }[k]}.html" class="${k === cur ? 'cur' : ''}">${k}</a>`).join('') + '<a href="compare.html">比較</a><a href="index.html">一覧</a>';
    document.body.appendChild(n);
    addEventListener('keydown', e => { if ((e.key === 'h' || e.key === 'H') && !e.metaKey && !e.ctrlKey && !/INPUT|TEXTAREA/.test(e.target.tagName)) document.documentElement.classList.toggle('clean'); });
    if (/[?&]clean/.test(location.search)) document.documentElement.classList.add('clean');
  };
  DS.drawer = function (btn, drawer) {
    const b = $(btn), d = $(drawer); if (!b || !d) return;
    b.addEventListener('click', () => d.classList.toggle('open'));
    $$('a', d).forEach(a => a.addEventListener('click', () => d.classList.remove('open')));
  };
  /* 画像が読めないときの保険（枠は残す） */
  DS.imgFallback = function (sel) {
    $$(sel).forEach(img => img.addEventListener('error', () => img.classList.add('broken')));
  };

  /* =====================================================
     TOP共通骨格：5案とも「同じ構成・同じ文言」で組む（比較用）
     違いは CSS（見た目）と、ヒーロー右側のビジュアル/ギミックだけ
     ===================================================== */
  DS.COPY = {
    eyebrow: 'NEXT LIVE 12.12 SAT ／ 予約受付中',
    catch: '生音で鳴らす、アップデートされた平成。',
    catchEn: 'Y2K is back — and this time, it’s played live.',
    nav: [['#about', 'SOUND'], ['#next', 'LIVE'], ['#members', 'MEMBER'], ['#schedule', 'SCHEDULE'], ['#sns', 'SNS']],
    about: {
      tag: '// 01 REAL SOUND', ha: '全部、', hb: '生演奏。',
      p: '打ち込みでも、ノスタルジーでもなく。4人が鳴らす“いま”の音で、2000年前後のきらめきをアップデートする。デリスパのライブは、聴けば分かる。',
      facts: ['LIVE BAND', '4 MEMBERS', 'Y2K × HEISEI'],
      cap: ['LIVE @AKASAKA', 'JUMP!', 'THE 4']
    },
    next: { tag: '// 02 NEXT LIVE', h: '次は、ここで会おう。', p: 'ひとりでも、はじめてでも。気になったら1分で予約。' },
    members: { tag: '// 03 MEMBER', h: 'THE 4 PLAYERS', p: 'ひとり3枚ずつ。タップ／スワイプでめくれます。' },
    schedule: { tag: '// 04 SCHEDULE', h: 'LIVE SCHEDULE' },
    sns: { tag: '// 05 FOLLOW', h: 'FOLLOW US', p: 'ライブ前に予習しよう。' },
    faq: [
      ['ひとりで行っても大丈夫？', 'ひとり参戦の方も多いです。気軽にどうぞ！（※回答文は仮）'],
      ['ノリ方がわからない…', '手拍子でも、じっと聴くだけでもOK。好きな楽しみ方で。（※回答文は仮）'],
      ['平成をリアルタイムで知らなくても楽しめる？', 'もちろん。知っている人はニヤリ、知らない人は新鮮に。（※回答文は仮）']
    ],
    ticker: ['LIVE ON STAGE', 'Y2K × HEISEI', 'NEW LIVE 12.12 AKASAKA', '全部、生演奏。', 'DELICIOUS×SPY', 'FIFTEEN OVER TEN'],
    sns_links: [['YouTube', 'https://www.youtube.com/@DELICIOUS-SPY'], ['X', 'https://x.com/DeliciousSPY49'], ['Instagram', 'https://www.instagram.com/delicious_spy2025/'], ['eggs', 'https://giggs.eggs.mu/artist/5a631a2fd07a11f080340a']],
    footer: '© DELICIOUS×SPY / ART of SOUND entertainment.JAPAN'
  };

  DS.renderTop = function (o) {
    const C = DS.COPY, L = DS.LIVE, app = $('#app');
    document.title = 'DELICIOUS×SPY | 案' + o.page + '「' + o.name + '」';
    app.innerHTML = `
<header class="site">
  <a href="#hero" class="logo">DELICIOUS<b>×</b>SPY</a>
  <nav class="pc">${C.nav.map(n => `<a href="${n[0]}">${n[1]}</a>`).join('')}<a href="#reserve" class="cta">予約する</a></nav>
  <button class="burger" id="burger" aria-label="メニュー">☰</button>
</header>
<div class="drawer" id="drawer">${C.nav.map(n => `<a href="${n[0]}">${n[1]}</a>`).join('')}<a href="#reserve">予約する</a></div>
<main id="top">
<section class="hero" id="hero">
  <div class="hero-bg" aria-hidden="true">${o.bg || ''}</div>
  <div class="wrap hero-grid">
    <div class="hero-main">
      <span class="eyebrow"><i></i>${C.eyebrow}</span>
      <h1 class="title"><span class="t1">DELICIOUS</span><span class="t2"><em class="x">×</em>SPY</span></h1>
      <p class="lead">${C.catch}<small>${C.catchEn}</small></p>
      <div class="nl" id="nl">
        <div class="nl-body">
          <small class="nl-tag">NEXT LIVE ／ 予約受付中</small>
          <b class="nl-title">${L.title}</b>
          <span class="nl-date">${L.dateLabel} ${L.dow}</span>
          <span class="nl-venue">${L.venue}</span>
          <span class="nl-time">OPEN ${L.open} ／ START ${L.startT}</span>
          <span class="nl-price">前売 ${yen(L.prices.adv)} ／ 学生 ${yen(L.prices.student)}</span>
          <span class="nl-cd">OPENまで あと <b data-cd="D">--</b>日 <b data-cd="H">--</b>:<b data-cd="M">--</b>:<b data-cd="S">--</b></span>
        </div>
        <a class="nl-go" id="nlGo" href="#reserve"><span>予約する</span><em>→</em></a>
      </div>
      <div class="hero-links"><a href="#members">4人を見る</a><a href="#schedule">ほかのライブ</a></div>
    </div>
    <div class="hero-visual" id="heroVisual">${o.visual || ''}</div>
  </div>
  <div class="scrollhint">SCROLL ↓</div>
</section>
<div class="tick" aria-hidden="true"><div class="tr" id="tr"></div></div>
<section class="sec" id="about">
  <div class="wrap about-grid">
    <div class="about-text reveal">
      <span class="tag">${C.about.tag}</span>
      <h2><span class="h-a">${C.about.ha}</span><span class="h-b">${C.about.hb}</span></h2>
      <p>${C.about.p}</p>
      <div class="facts">${C.about.facts.map(f => `<span>${f}</span>`).join('')}</div>
    </div>
    <div class="photos reveal">
      ${['live1', 'live2', 'band'].map((k, i) => `<figure class="tilt"><img src="${DS.PHOTO[k]}" alt="" loading="lazy"><figcaption>${C.about.cap[i]}</figcaption></figure>`).join('')}
    </div>
  </div>
</section>
<section class="sec" id="next">
  <div class="wrap">
    <div class="sec-head reveal"><span class="tag">${C.next.tag}</span><h2>${C.next.h}</h2><p>${C.next.p}</p></div>
    <div class="live-grid">
      <div class="card lcard tilt reveal">
        <div class="flyer"><img id="flyer" src="${L.flyer}" alt="${L.title} フライヤー"></div>
        <div class="ltitle">${L.title}</div><div class="lsub">${L.sub} ／ ${L.presenter}</div>
        <div class="ldate">${L.dateLabel} (${L.dow})</div><div class="lvenue">${L.venue} ／ OPEN ${L.open} ・ START ${L.startT}</div>
        <div class="cdl" data-cd-label>OPENまで、あと…</div>
        <div class="cd"><div><b data-cd="D">--</b><small>DAYS</small></div><div><b data-cd="H">--</b><small>HRS</small></div><div><b data-cd="M">--</b><small>MIN</small></div><div><b data-cd="S">--</b><small>SEC</small></div></div>
      </div>
      <div id="reserve">
        <div class="card rvcard reveal" id="rvMount"></div>
        <div class="faq reveal">${C.faq.map(f => `<details><summary>${f[0]}</summary><p>${f[1]}</p></details>`).join('')}</div>
      </div>
    </div>
  </div>
</section>
<section class="sec" id="members">
  <div class="wrap">
    <div class="sec-head reveal"><span class="tag">${C.members.tag}</span><h2>${C.members.h}</h2><p>${C.members.p}</p></div>
    <div class="mgrid" id="mgrid"></div>
  </div>
</section>
<section class="sec" id="schedule">
  <div class="wrap">
    <div class="sec-head reveal"><span class="tag">${C.schedule.tag}</span><h2>${C.schedule.h}</h2></div>
    <div class="reveal" id="scMount"></div>
  </div>
</section>
<section class="sec" id="sns">
  <div class="wrap">
    <div class="sec-head reveal"><span class="tag">${C.sns.tag}</span><h2>${C.sns.h}</h2><p>${C.sns.p}</p></div>
    <div class="sns reveal">${C.sns_links.map(l => `<a class="btn" href="${l[1]}" target="_blank" rel="noopener">${l[0]}</a>`).join('')}</div>
  </div>
</section>
</main>
<footer><div class="logo">DELICIOUS<b>×</b>SPY</div><p>${C.footer} ／ 案${o.page} モック</p></footer>`;
    const tk = C.ticker.map(w => `<span>${w}<i>✦</i></span>`).join('');
    $('#tr').innerHTML = tk + tk + tk + tk;
    DS.nav(o.page); DS.drawer('#burger', '#drawer');
    DS.reserve('#rvMount'); DS.schedule('#scMount'); DS.members('#mgrid');
    DS.sticky(); DS.countdown(); DS.reveal();
  };
})();
