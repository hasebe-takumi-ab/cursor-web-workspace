/* =====================================================
   THE POWER OF POP トンマナ案用の補助
   - ../direction/common.js の DS.renderTop を使い、構成・機能を揃える
   - 文言だけ、新しいバンドコンセプトに差し替える
   ※ 検証用モック。本番コードとは無関係
   ===================================================== */
(function () {
  'use strict';
  const PAGES = [
    ['1', '1_everyday.html', '日常メロディ'],
    ['2', '2_etoile.html', 'エトワール'],
    ['3', '3_quiet.html', 'ふとした日常'],
    ['4', '4_cheer.html', '応援ソング'],
    ['5', '5_power.html', 'POWER OF POP'],
    ['6', '6_loose_color.html', 'ルーズリーフ配色']
  ];

  const COPY = {
    eyebrow: 'NEXT LIVE 12.12 SAT ／ 予約受付中',
    catch: 'いっしょに歌える、生演奏。',
    catchEn: 'PLAYED LIVE',
    about: {
      tag: '01 SOUND',
      ha: '全部、',
      hb: '生演奏。',
      p: '打ち込みではなく、4人がその場で鳴らす音。ライブハウスで聴くと、距離が近い。（※本文は仮）',
      facts: ['LIVE BAND', '4 MEMBERS', 'ALL LIVE'],
      cap: ['LIVE @AKASAKA', 'JUMP!', 'THE 4']
    },
    next: { tag: '02 NEXT LIVE', h: '次は、ここで会おう。', p: 'ひとりでも、はじめてでも。気になったら1分で予約。' },
    members: { tag: '03 MEMBER', h: 'THE 4 PLAYERS', p: 'ひとり3枚ずつ。タップ／スワイプでめくれます。' },
    schedule: { tag: '04 SCHEDULE', h: 'LIVE SCHEDULE' },
    sns: { tag: '05 FOLLOW', h: 'FOLLOW US', p: 'ライブ前に予習しよう。' },
    faq: [
      ['ひとりで行っても大丈夫？', 'ひとり参戦の方も多いです。気軽にどうぞ！（※回答文は仮）'],
      ['ノリ方がわからない…', '手拍子でも、じっと聴くだけでもOK。好きな楽しみ方で。（※回答文は仮）'],
      ['はじめてでも楽しめますか？', 'もちろん。初めての方も、そのまま入れます。（※回答文は仮）']
    ],
    ticker: ['LIVE ON STAGE', '全部、生演奏。', 'NEW LIVE 12.12 AKASAKA', 'DELICIOUS×SPY', 'FIFTEEN OVER TEN', 'スタートライン']
  };

  window.POP = {
    pages: PAGES,
    applyCopy() {
      Object.assign(DS.COPY, COPY);
      DS.COPY.about = COPY.about;
      DS.COPY.next = COPY.next;
      DS.COPY.members = COPY.members;
      DS.COPY.schedule = COPY.schedule;
      DS.COPY.sns = COPY.sns;
      DS.COPY.faq = COPY.faq;
      DS.COPY.ticker = COPY.ticker;
    },
    render(opt) {
      this.applyCopy();
      DS.renderTop(opt);
      document.title = 'DELICIOUS×SPY | POPトンマナ案' + opt.page + '「' + opt.name + '」';
      const old = document.querySelector('.dsn');
      if (old) old.remove();
      const n = document.createElement('div');
      n.className = 'ppn';
      n.innerHTML = '<span>POP</span>' + PAGES.map(p => `<a href="${p[1]}" class="${p[0] === opt.page ? 'cur' : ''}" title="${p[2]}">${p[0]}</a>`).join('') + '<a href="index.html">一覧</a>';
      document.body.appendChild(n);
      const fp = document.querySelector('footer p');
      if (fp) fp.textContent = DS.COPY.footer + ' ／ POPトンマナ案' + opt.page + ' モック';
    }
  };
})();
