(function () {
  'use strict';
  const PAGES = [
    ['top', 'index.html', 'TOP'],
    ['profile', 'profile.html', 'PROFILE'],
    ['live', 'live.html', 'LIVE'],
    ['discography', 'discography.html', 'DISCOGRAPHY'],
    ['news', 'news.html', 'NEWS'],
    ['youtube', 'youtube.html', 'YOUTUBE']
  ];
  const page = document.body.dataset.page || 'top';
  if (/[?&]clean(?:&|$)/.test(location.search)) document.documentElement.classList.add('clean');

  const header = document.createElement('header');
  header.className = 'site';
  header.innerHTML = `<a class="logo" href="index.html">DELICIOUS<b>×</b>SPY</a>
    <nav class="pc">${PAGES.map(p => `<a href="${p[1]}" class="${p[0] === page ? 'cur' : ''}">${p[2]}</a>`).join('')}<a class="cta" href="live.html">LIVEへ</a></nav>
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
  footer.innerHTML = `<div class="wrap"><div class="logo">DELICIOUS<b>×</b>SPY</div><p>© DELICIOUS×SPY / ART of SOUND entertainment.JAPAN ／ 案5トンマナ リニューアルモック</p></div>`;
  document.body.appendChild(footer);

  const nav = document.createElement('div');
  nav.className = 'r5n';
  nav.innerHTML = '<span>案5</span>' + PAGES.map(p => `<a href="${p[1]}" class="${p[0] === page ? 'cur' : ''}">${p[2]}</a>`).join('') + '<a href="../direction/index.html">一覧</a>';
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
})();
