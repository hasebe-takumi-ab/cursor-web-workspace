(function () {
  'use strict';
  const hrefFor = file => (typeof dsHref === 'function' ? dsHref(file) : file);
  const PAGES = [
    ['top', hrefFor('index.html'), 'TOP'],
    ['profile', hrefFor('profile.html'), 'ABOUT'],
    ['live', hrefFor('live.html'), 'LIVE'],
    ['discography', hrefFor('discography.html'), 'MUSIC'],
    ['news', hrefFor('news.html'), 'NEWS'],
    ['movie', hrefFor('movie.html'), 'MOVIE'],
    ['art-of-sound', hrefFor('art-of-sound.html'), 'ORGANIZATION']
  ];
  const page = document.body.dataset.page || 'top';
  const current = page === 'news-detail' ? 'news' : page;
  const header = document.createElement('header');
  header.className = 'site';
  header.innerHTML = `<a class="logo" href="${hrefFor('index.html')}">DELICIOUS<b>×</b>SPY</a>
    <nav class="pc">${PAGES.map(p => `<a href="${p[1]}" class="${p[0] === current ? 'cur' : ''}"${p[0] === current ? ' aria-current="page"' : ''}>${p[2]}</a>`).join('')}</nav>
    <button class="burger" type="button" aria-label="メニュー">☰</button>`;
  const drawer = document.createElement('div');
  drawer.className = 'drawer';
  drawer.id = 'drawer';
  drawer.innerHTML = PAGES.map(p => `<a href="${p[1]}" class="${p[0] === current ? 'cur' : ''}"${p[0] === current ? ' aria-current="page"' : ''}>${p[2]}</a>`).join('');
  document.body.prepend(drawer);
  document.body.prepend(header);

  const blocks = document.createElement('div');
  blocks.className = 'blocks';
  blocks.setAttribute('aria-hidden', 'true');
  blocks.innerHTML = '<i></i><i></i>';
  document.body.prepend(blocks);

  const footer = document.createElement('footer');
  footer.className = 'ds-footer';
  footer.innerHTML = `<div class="wrap"><div class="logo">DELICIOUS<b>×</b>SPY</div><p>© DELICIOUS×SPY / <a href="${hrefFor('art-of-sound.html')}">ART of SOUND entertainment.JAPAN</a></p></div>`;
  document.body.appendChild(footer);

  (function loadNextLive() {
    const card = document.querySelector('[data-next-live]');
    if (!card) return;
    const textOf = el => (el && el.textContent ? el.textContent.replace(/\s+/g, ' ').trim() : '');
    const parseShow = article => {
      if (!article) return null;
      const title = textOf(article.querySelector('h2'));
      const date = textOf(article.querySelector('.date'));
      if (!title || !date) return null;
      const line = textOf(article.querySelector('.lb > p'));
      const parts = line.split('／').map(part => part.trim()).filter(Boolean);
      const eventName = parts[0] && parts[0].charAt(0) !== '@' ? parts[0] : '';
      const venuePart = parts.find(part => part.charAt(0) === '@' || part.charAt(0) === '＠') || '';
      const venue = venuePart ? '@' + venuePart.slice(1).trim() : '';
      const timeBox = article.querySelector('.meta > div');
      const timeLabel = textOf(timeBox && timeBox.querySelector('small'));
      const timeValue = textOf(timeBox && timeBox.querySelector('b'));
      let time = '';
      if (/^OPEN\s*\/\s*START$/i.test(timeLabel)) {
        const times = timeValue.split(/\s*\/\s*/).map(part => part.trim()).filter(Boolean);
        time = times.length >= 2
          ? 'OPEN ' + times[0] + ' / START ' + times[1]
          : ('OPEN / START' + (timeValue ? ' ' + timeValue : '')).trim();
      } else {
        time = (timeLabel + (timeValue ? ' ' + timeValue : '')).trim();
      }
      return {
        id: article.id || '',
        title,
        date,
        eventName,
        venue,
        time,
        ticket: Boolean(article.querySelector('.acts a[href]'))
      };
    };
    const fill = show => {
      const tag = card.querySelector('.hl-tag');
      const heading = card.querySelector('h2');
      const date = card.querySelector('.hl-date');
      const event = card.querySelector('.hl-event');
      const meta = card.querySelector('.hl-meta');
      const go = card.querySelector('.hl-go');
      if (tag) tag.textContent = show.ticket ? 'NEXT LIVE / 予約受付中' : 'NEXT LIVE';
      if (heading) heading.textContent = show.title;
      if (date) date.textContent = show.date;
      if (event) {
        event.replaceChildren();
        if (show.eventName) {
          const name = document.createElement('span');
          name.className = 'hl-name';
          name.append(show.eventName, document.createElement('br'));
          event.append(name);
        }
        if (show.venue) event.append(show.venue);
      }
      if (meta) meta.textContent = show.time;
      if (go) {
        const live = hrefFor('live.html');
        go.href = show.id ? live + '#' + encodeURIComponent(show.id) : live;
      }
    };
    fetch(hrefFor('live.html'), {cache: 'no-store', credentials: 'same-origin'})
      .then(res => (res.ok ? res.text() : Promise.reject()))
      .then(html => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const show = parseShow(doc.querySelector('.live-list article.live'));
        if (show) fill(show);
      })
      .catch(() => {});
  })();

  (function loadNews() {
    const list = document.querySelector('.news[data-news-limit]');
    if (!list) return;
    const paginate = list.hasAttribute('data-news-paginate');
    const pager = paginate ? document.querySelector('.news-pager') : null;
    const limit = Math.max(1, Number(list.dataset.newsLimit) || (paginate ? 10 : 3));
    const hidePager = () => {
      if (!pager) return;
      pager.hidden = true;
      pager.replaceChildren();
    };
    const status = (text, href) => {
      const p = document.createElement('p');
      p.className = 'news-status';
      p.textContent = text;
      if (href) {
        p.append(' ');
        const a = document.createElement('a');
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = '公式NEWS';
        p.append(a);
      }
      list.replaceChildren(p);
      hidePager();
    };
    const decode = html => {
      const box = document.createElement('textarea');
      box.innerHTML = html;
      return box.value;
    };
    const labelFor = ids => {
      if (ids.includes(11)) return 'RELEASE';
      if (ids.includes(12)) return 'LIVE';
      if (ids.includes(13)) return '御礼';
      return 'NEWS';
    };
    const imageFor = post => {
      const media = post._embedded && post._embedded['wp:featuredmedia'] && post._embedded['wp:featuredmedia'][0];
      if (!media || media.code) return '';
      const sizes = media.media_details && media.media_details.sizes;
      const pick = sizes && (sizes.medium || sizes.medium_large);
      return (pick && pick.source_url) || media.source_url || '';
    };
    const newsHref = post => {
      if (window.dsNewsPreview === 'local') {
        return '/news-detail/?url=' + encodeURIComponent(post.link);
      }
      if (window.dsNewsPreview === 'wordpress') {
        const url = new URL(post.link);
        url.searchParams.set('ds-preview', '1');
        return url.href;
      }
      return post.link;
    };
    const pageHref = page => {
      const url = new URL(location.href);
      if (page <= 1) url.searchParams.delete('news-page');
      else url.searchParams.set('news-page', String(page));
      return url.pathname + url.search + url.hash;
    };
    const requestedPage = () => {
      if (!paginate) return 1;
      const raw = new URLSearchParams(location.search).get('news-page');
      const page = parseInt(raw || '1', 10);
      return Number.isFinite(page) && page > 0 ? page : 1;
    };
    const pageItems = (current, total) => {
      if (total <= 7) return Array.from({length: total}, (_, i) => i + 1);
      const items = [];
      const push = n => {
        if (!items.length || items[items.length - 1] !== n) items.push(n);
      };
      push(1);
      const start = Math.max(2, current - 1);
      const end = Math.min(total - 1, current + 1);
      if (start > 2) items.push('dots');
      for (let n = start; n <= end; n++) push(n);
      if (end < total - 1) items.push('dots');
      push(total);
      return items;
    };
    const renderPager = (current, total) => {
      if (!pager) return;
      if (!paginate || total <= 1) {
        hidePager();
        return;
      }
      pager.hidden = false;
      pager.replaceChildren();
      const pages = document.createElement('div');
      pages.className = 'news-pager-pages';
      if (current > 1) {
        const prev = document.createElement('a');
        prev.href = pageHref(current - 1);
        prev.rel = 'prev';
        prev.textContent = '前へ';
        pages.append(prev);
      }
      pageItems(current, total).forEach(item => {
        if (item === 'dots') {
          const dots = document.createElement('span');
          dots.className = 'dots';
          dots.setAttribute('aria-hidden', 'true');
          dots.textContent = '…';
          pages.append(dots);
          return;
        }
        if (item === current) {
          const cur = document.createElement('span');
          cur.className = 'current';
          cur.setAttribute('aria-current', 'page');
          cur.textContent = String(item);
          pages.append(cur);
          return;
        }
        const a = document.createElement('a');
        a.href = pageHref(item);
        a.textContent = String(item);
        pages.append(a);
      });
      if (current < total) {
        const next = document.createElement('a');
        next.href = pageHref(current + 1);
        next.rel = 'next';
        next.textContent = '次へ';
        pages.append(next);
      }
      pager.append(pages);
    };
    const renderPosts = posts => {
      list.replaceChildren();
      posts.forEach(post => {
        const a = document.createElement('a');
        a.href = newsHref(post);
        if (window.dsNewsPreview !== 'local') {
          a.target = '_blank';
          a.rel = 'noopener';
        }
        const src = imageFor(post);
        if (src) {
          const img = document.createElement('img');
          img.src = src;
          img.alt = '';
          a.append(img);
        } else {
          const ph = document.createElement('span');
          ph.className = 'news-thumb';
          ph.setAttribute('aria-hidden', 'true');
          a.append(ph);
        }
        const body = document.createElement('span');
        body.className = 'news-body';
        const date = document.createElement('span');
        date.textContent = String(post.date || '').slice(0, 10).replace(/-/g, '.');
        const cat = document.createElement('span');
        cat.className = 'cat';
        cat.textContent = labelFor(post.categories || []);
        const title = document.createElement('b');
        title.textContent = decode(post.title && post.title.rendered ? post.title.rendered : '');
        body.append(date, cat, title);
        a.append(body);
        list.append(a);
      });
    };
    const endpoint = page =>
      'https://delicious-spy.com/wp-json/wp/v2/posts?per_page=' + limit
      + (paginate ? '&page=' + page : '')
      + '&_embed=wp:featuredmedia&_fields=date,link,title,categories,_links,_embedded';
    const readPage = res => {
      const totalPages = Math.max(1, Number(res.headers.get('X-WP-TotalPages')) || 1);
      return res.json().then(posts => ({ok: res.ok, status: res.status, posts, totalPages}));
    };
    status('読み込み中');
    const page = requestedPage();
    fetch(endpoint(page))
      .then(readPage)
      .then(result => {
        if (paginate && !result.ok && result.status === 400) {
          return fetch(endpoint(1)).then(readPage).then(first => {
            if (!first.ok) throw new Error('news');
            status('このページはありません');
            renderPager(Math.min(page, first.totalPages), first.totalPages);
            return null;
          });
        }
        if (!result.ok) throw new Error('news');
        return result;
      })
      .then(result => {
        if (!result) return;
        const posts = result.posts;
        if (!Array.isArray(posts) || !posts.length) {
          status('ニュースはまだありません');
          return;
        }
        renderPosts(posts);
        if (paginate) renderPager(page, result.totalPages);
      })
      .catch(() => status('ニュースを読み込めませんでした。', 'https://delicious-spy.com/news/'));
  })();

  const photo = document.querySelector('.hero-photo');
  const sound = document.querySelector('.hero-sound');
  if (photo) {
    photo.classList.add('is-playing');
    photo.innerHTML = '<iframe src="https://www.youtube.com/embed/_113YRstHsI?autoplay=1&mute=1&playsinline=1&rel=0&enablejsapi=1" title="エトワール ~FIFTEEN OVER TEN~short" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>';
    if (sound) {
      sound.hidden = false;
      sound.addEventListener('click', () => {
        const frame = photo.querySelector('iframe');
        frame.contentWindow.postMessage('{"event":"command","func":"unMute","args":""}', '*');
        frame.contentWindow.postMessage('{"event":"command","func":"setVolume","args":[100]}', '*');
        sound.hidden = true;
      });
    }
  }

  header.querySelector('.burger').addEventListener('click', () => drawer.classList.toggle('open'));
  drawer.querySelectorAll('a').forEach(a => a.addEventListener('click', () => drawer.classList.remove('open')));

  (function lyricsModal() {
    const modals = [...document.querySelectorAll('.lyric-modal')];
    if (!modals.length) return;
    let lastFocus = null;
    let openModal = null;
    const block = e => e.preventDefault();
    const albumModal = document.getElementById('lyric-album');
    function showAlbumList() {
      if (!albumModal) return;
      albumModal.querySelector('.lyric-tracks').hidden = false;
      albumModal.querySelector('.lyric-body').hidden = true;
      albumModal.querySelector('.lyric-credit').hidden = true;
      albumModal.querySelector('.lyric-back').hidden = true;
      albumModal.querySelector('.lyric-head .type').textContent = '1st Album';
      albumModal.querySelector('.lyric-head h2').textContent = '作戦会議vol.1';
      albumModal.querySelector('.lyric-body').innerHTML = '';
      albumModal.querySelector('.lyric-credit').textContent = '';
    }
    function showAlbumSong(songId) {
      if (!albumModal) return;
      const body = albumModal.querySelector('.lyric-body');
      const credit = albumModal.querySelector('.lyric-credit');
      let title = '';
      let creditText = '';
      let html = '';
      if (songId === 'message') {
        const source = document.getElementById('lyric-message');
        title = 'メッセージ';
        creditText = source.querySelector('.lyric-credit').textContent;
        html = source.querySelector('.lyric-body').innerHTML;
      } else {
        const source = albumModal.querySelector('.album-song[data-song="' + songId + '"]');
        if (!source) return;
        title = source.dataset.title;
        creditText = source.dataset.credit;
        html = source.innerHTML;
      }
      body.innerHTML = html;
      credit.textContent = creditText;
      body.hidden = false;
      credit.hidden = false;
      albumModal.querySelector('.lyric-tracks').hidden = true;
      albumModal.querySelector('.lyric-back').hidden = false;
      albumModal.querySelector('.lyric-head .type').textContent = '作戦会議vol.1';
      albumModal.querySelector('.lyric-head h2').textContent = title;
      body.scrollTop = 0;
      albumModal.querySelector('.lyric-back').focus();
    }
    function close(restoreFocus) {
      modals.forEach(modal => { modal.hidden = true; });
      openModal = null;
      document.body.classList.remove('lyric-open');
      showAlbumList();
      if (restoreFocus !== false && lastFocus && lastFocus.focus) lastFocus.focus();
    }
    function open(id) {
      const target = document.getElementById(id);
      if (!target) return;
      lastFocus = document.activeElement;
      close(false);
      target.hidden = false;
      openModal = target;
      document.body.classList.add('lyric-open');
      if (target === albumModal) showAlbumList();
      target.querySelector('.lyric-close').focus();
    }
    modals.forEach(modal => {
      const panel = modal.querySelector('.lyric-panel');
      ['copy', 'cut', 'contextmenu', 'selectstart', 'dragstart'].forEach(type => {
        panel.addEventListener(type, block);
      });
      modal.querySelector('.lyric-close').addEventListener('click', () => close());
      modal.addEventListener('click', e => {
        if (e.target === modal) close();
      });
    });
    document.querySelectorAll('[data-lyric]').forEach(btn => {
      btn.addEventListener('click', () => open('lyric-' + btn.dataset.lyric));
    });
    if (albumModal) {
      albumModal.querySelectorAll('[data-album-song]').forEach(btn => {
        btn.addEventListener('click', () => showAlbumSong(btn.dataset.albumSong));
      });
      albumModal.querySelector('.lyric-back').addEventListener('click', () => {
        showAlbumList();
        albumModal.querySelector('.lyric-close').focus();
      });
    }
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && openModal) close();
    });
  })();

  document.querySelectorAll('[data-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.filter;
      document.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('on', b === btn));
      document.querySelectorAll('[data-kind]').forEach(card => {
        card.hidden = kind !== 'all' && card.dataset.kind !== kind;
        if (card.hidden) return;
        card.querySelectorAll('img[data-src]').forEach(img => {
          if (!img.getAttribute('src')) img.src = img.dataset.src;
        });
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

    let tap = null;
    const TAP_MOVE = 12;

    addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!e.isPrimary) return;
      tap = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        scrollX: scrollX,
        scrollY: scrollY,
        moved: false
      };
    }, { passive: true });

    addEventListener('pointermove', e => {
      if (!tap || e.pointerId !== tap.id || tap.moved) return;
      const dx = e.clientX - tap.x;
      const dy = e.clientY - tap.y;
      if (dx * dx + dy * dy > TAP_MOVE * TAP_MOVE) tap.moved = true;
    }, { passive: true });

    function endTap(e) {
      if (!tap || e.pointerId !== tap.id) return;
      const start = tap;
      tap = null;
      if (e.type === 'pointercancel' || start.moved) return;
      if (Math.abs(scrollX - start.scrollX) > 2 || Math.abs(scrollY - start.scrollY) > 2) return;
      spawn(start.x, start.y);
    }
    addEventListener('pointerup', endTap, { passive: true });
    addEventListener('pointercancel', endTap, { passive: true });
  })();
})();
