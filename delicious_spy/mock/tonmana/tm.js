/* =====================================================
   トンマナ案用の小さな補助
   - ../direction/common.js の DS.renderTop をそのまま使い、構成・文言・機能を揃える
   - common.js が出す旧5案用ナビ（.dsn）を消し、この4案用のナビに差し替える
   ※ 検証用モック。本番コードとは無関係
   ===================================================== */
(function () {
  'use strict';
  const PAGES = [
    ['1', '1_vv_pop.html', 'ビレバンPOP'],
    ['2', '2_neon_chalk.html', '蛍光チョーク'],
    ['3', '3_heisei_deco.html', '平成デコ'],
    ['4', '4_fluoro_pro.html', '大人の蛍光'],
    ['4b', '4b_aoharu.html', '大人の青春'],
    ['4c', '4c_film.html', '放課後フィルム'],
    ['4d', '4d_blue.html', '青の季節'],
    ['4e', '4e_looseleaf.html', 'ルーズリーフ']
  ];
  window.TM = {
    render(opt) {
      DS.renderTop(opt);
      document.title = 'DELICIOUS×SPY | トンマナ案' + opt.page + '「' + opt.name + '」';
      const old = document.querySelector('.dsn');
      if (old) {
        old.remove();
      }
      const n = document.createElement('div');
      n.className = 'tmn';
      n.innerHTML = '<span>TONE</span>' + PAGES.map(p => `<a href="${p[1]}" class="${p[0] === opt.page ? 'cur' : ''}" title="${p[2]}">${p[0]}</a>`).join('') + '<a href="index.html">一覧</a>';
      document.body.appendChild(n);
      /* フッターの「案X モック」表記を差し替え */
      const fp = document.querySelector('footer p');
      if (fp) {
        fp.textContent = DS.COPY.footer + ' ／ トンマナ案' + opt.page + ' モック';
      }
    }
  };
})();
