#!/usr/bin/env python3
"""prod をローカルで表示し、同じファイルから WordPress 貼り付け用の内容を作る。

起動: python3 delicious_spy/preview_prod.py
プレビュー: http://127.0.0.1:8766/index.html
貼り付け用: http://127.0.0.1:8766/wordpress/
"""
import html
import json
import re
import ssl
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent / 'prod'

# ファイル名: (表示名, WordPress の URL)
# LIVE / NEWS / ORGANIZATION は旧公開ページとスラッグがぶつからない名前にする。
PAGES = {
    'index.html': ('TOP', '/preview/'),
    'profile.html': ('ABOUT', '/preview/about/'),
    'live.html': ('LIVE', '/preview/schedule/'),
    'discography.html': ('MUSIC', '/preview/music/'),
    'news.html': ('NEWS', '/preview/topics/'),
    'movie.html': ('MOVIE', '/preview/movie/'),
    'vo.html': ('池田 華桜', '/preview/vo/'),
    'gt.html': ('富井 龍介', '/preview/gt/'),
    'ba.html': ('HIRO', '/preview/ba/'),
    'dr.html': ('HiKaRu', '/preview/dr/'),
    'art-of-sound.html': ('ART of SOUND entertainment.JAPAN', '/preview/organization/'),
    'kagura-aigeki.html': ('池田華桜アイゲキ卒業のお知らせ', '/preview/kagura-aigeki/'),
    'contact.html': ('お問い合わせ', '/preview/contact/'),
}

CONTACT_SHORTCODE = '[contact-form-7 id="303"]'

LINK = re.compile(
    r'(?<=[\'"])(' + '|'.join(re.escape(name) for name in PAGES) + r')(?=[\'"#?])'
)


def page_slug(name):
    url = PAGES[name][1]
    if url == '/preview/':
        return ''
    return url.strip('/').split('/')[-1]


def relative_link(from_name, to_name):
    slug = page_slug(to_name)
    if from_name == 'index.html':
        return './' if not slug else slug + '/'
    return '../' if not slug else '../' + slug + '/'


def rewrite(text, from_name):
    return LINK.sub(lambda m: relative_link(from_name, m.group(1)), text)


def root_url(preview_url):
    if preview_url == '/preview/':
        return '/'
    if preview_url.startswith('/preview/'):
        return '/' + preview_url[len('/preview/'):]
    return preview_url


def parse_css(css):
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)

    def block(i):
        out = []
        start = i
        while i < len(css):
            c = css[i]
            if c in '\'"':
                quote = c
                i += 1
                while i < len(css) and css[i] != quote:
                    i += 2 if css[i] == '\\' else 1
                i += 1
                continue
            if c == '{':
                selector = css[start:i].strip()
                if selector.startswith(('@media', '@supports')):
                    children, i = block(i + 1)
                    out.append((selector, children))
                else:
                    j = i + 1
                    depth = 1
                    while j < len(css) and depth:
                        if css[j] == '{':
                            depth += 1
                        elif css[j] == '}':
                            depth -= 1
                        j += 1
                    out.append((selector, css[i + 1:j - 1]))
                    i = j
                start = i
                continue
            if c == '}':
                return out, i + 1
            i += 1
        return out, i

    return block(0)[0]


def split_selectors(selector):
    out = []
    depth = 0
    start = 0
    for i, c in enumerate(selector):
        if c in '([':
            depth += 1
        elif c in ')]':
            depth -= 1
        elif c == ',' and depth == 0:
            out.append(selector[start:i].strip())
            start = i + 1
    out.append(selector[start:].strip())
    return out


def detail_css():
    """記事本文の既存デザインを保ち、共通ヘッダー・フッターのスタイルだけを使う。"""
    def scope(selector):
        if selector == ':root':
            return ['html:has(body.ds-detail)']
        if selector in ('a', 'img', 'button'):
            return [
                f'body.ds-detail > {root} {selector}'
                for root in ('header.site', '.drawer', 'footer.ds-footer')
            ]
        if selector == '.wrap':
            return ['body.ds-detail > footer.ds-footer .wrap']
        if selector == '.logo' or selector.startswith('.logo '):
            suffix = selector[len('.logo'):]
            return [
                'body.ds-detail > header.site .logo' + suffix,
                'body.ds-detail > footer.ds-footer .logo' + suffix,
            ]
        for prefix in ('header.site', '.drawer', '.blocks', '.paint-fx'):
            if selector.startswith(prefix):
                return ['body.ds-detail > ' + selector]
        if selector.startswith('nav.pc'):
            return ['body.ds-detail > header.site ' + selector]
        if selector == '.burger':
            return ['body.ds-detail > header.site .burger']
        if selector == 'footer' or selector.startswith('footer '):
            return ['body.ds-detail > footer.ds-footer' + selector[len('footer'):]]
        return []

    def render(nodes):
        out = []
        for selector, body in nodes:
            if isinstance(body, list):
                inner = render(body)
                if inner:
                    out.append(selector + '{\n' + inner + '\n}')
            else:
                selectors = []
                for part in split_selectors(selector):
                    selectors.extend(scope(part))
                if selectors:
                    out.append(','.join(selectors) + '{' + body + '}')
        return '\n'.join(out)

    reset = (
        'body.ds-detail > :is(header.site,.drawer,.blocks,footer.ds-footer),'
        'body.ds-detail > :is(header.site,.drawer,.blocks,footer.ds-footer) *'
        '{box-sizing:border-box;margin:0;padding:0}\n'
    )
    css = (ROOT / 'theme.css').read_text(encoding='utf-8')
    extra = (ROOT / 'news-detail.css').read_text(encoding='utf-8')
    return reset + render(parse_css(css)) + '\n' + extra


def wordpress_content(name):
    source = (ROOT / name).read_text(encoding='utf-8')
    body = re.search(r'<body\b([^>]*)>(.*)</body>', source, re.S)
    if not body:
        raise ValueError(f'{name}: body が見つかりません')
    page = re.search(r'data-page="([^"]+)"', body.group(1))
    page_name = page.group(1) if page else 'top'
    inner = re.sub(r'\s*<script src="theme\.js(?:\?[^"]*)?"></script>\s*', '\n', body.group(2))
    if name == 'contact.html':
        inner = re.sub(
            r'\s*<!-- ローカルプレビュー専用。WordPress には本物の Contact Form 7 を貼る。 -->\s*'
            r'<form class="contact-preview"[\s\S]*?</form>',
            '',
            inner,
            count=1,
        )
        if 'contact-preview' in inner or 'data-ds-contact-form' not in inner:
            raise ValueError('contact.html: WordPress 用の本文から確認用フォームを外せませんでした')
    return (
        f'<div class="ds-page-content" data-ds-page="{html.escape(page_name)}">\n'
        + rewrite(inner, name).strip() + '\n</div>\n'
    )


SHARED_START = r'''
  const params = new URLSearchParams(location.search);
  const preview = settings.local || params.get('ds-preview') === '1';
  const path = location.pathname.replace(/\/?$/, '/');
  const postPath = /^\/\d{4}\/\d{2}\/\d{2}\//.test(path);
  let style = null;
  let homeIsNew = false;

  function applyStyle(kind) {
    if (!style) {
      style = document.createElement('style');
      style.id = 'ds-shared-style';
    }
    style.textContent = kind === 'detail' ? settings.detailCss : settings.pageCss;
    document.head.appendChild(style);
  }

  function hideCocoonChrome() {
    if (document.getElementById('ds-chrome-hide')) return;
    const hide = document.createElement('style');
    hide.id = 'ds-chrome-hide';
    hide.textContent = 'body:has([data-ds-page]) #header-container,body:has([data-ds-page]) #header,body:has([data-ds-page]) #navi,body:has([data-ds-page]) #footer,body:has([data-ds-page]) .mobile-header-menu-buttons,body:has([data-ds-page]) #go-to-top{display:none!important}';
    document.head.appendChild(hide);
  }

  hideCocoonChrome();

  if (!settings.local && path !== '/' && Object.prototype.hasOwnProperty.call(settings.pages, path)) {
    applyStyle('page');
  } else if (!settings.local && postPath && (preview || settings.final)) {
    applyStyle('detail');
  } else if (!settings.local) {
    const watch = new MutationObserver(() => {
      if (document.querySelector('[data-ds-page]')) {
        applyStyle('page');
        watch.disconnect();
      }
    });
    watch.observe(document.documentElement, {childList: true, subtree: true});
  }

  function siteRoot() {
    if (path === '/preview/' || path.indexOf('/preview/') === 0) return '/preview/';
    if (homeIsNew) return '/';
    if (postPath || preview) return '/preview/';
    return '/';
  }

  function dsHref(file) {
    const slug = Object.prototype.hasOwnProperty.call(settings.files, file) ? settings.files[file] : '';
    const root = siteRoot();
    if (settings.local) return '/' + file;
    if (postPath || (path.indexOf(root) !== 0 && root === '/preview/')) {
      return slug ? root + slug + '/' : root;
    }
    if (path.indexOf(root) !== 0) return slug ? root + slug + '/' : root;
    const rest = path.slice(root.length);
    if (!rest) return slug ? slug + '/' : './';
    return slug ? '../' + slug + '/' : '../';
  }
  window.dsHref = dsHref;

  const homeReady = settings.local
    ? Promise.resolve()
    : fetch('/', {credentials: 'same-origin', cache: 'no-store'})
        .then(res => res.ok ? res.text() : '')
        .then(html => { homeIsNew = /data-ds-page=["']top["']/.test(html); })
        .catch(() => {});

  function init() {
    const body = document.body;
    const marker = body.querySelector('[data-ds-page]');
    const isPost = body.classList.contains('single-post');
    const newsReady = settings.final || preview || homeIsNew;
    const isDetail = isPost && newsReady;

    if (!marker && !isDetail) {
      if (style) style.remove();
      return;
    }
    // 以前の形式で貼り付けた固定ページとの重複を防ぐ。
    if (body.querySelector('header.site')) return;

    body.classList.add('ds-wordpress');
    if (isDetail) {
      body.classList.add('ds-detail');
      body.dataset.page = 'news-detail';
    } else {
      body.dataset.page = marker.dataset.dsPage;
      // Cocoon の記事用スタイルの影響を受けないよう、本文を外へ移す。
      const container = marker.closest('#container');
      if (container && marker.classList.contains('ds-page-content')) {
        const formSlot = marker.querySelector('[data-ds-contact-form]');
        if (formSlot) {
          document.querySelectorAll('.wpcf7').forEach(form => {
            if (!formSlot.contains(form)) formSlot.appendChild(form);
          });
        }
        body.appendChild(marker);
        container.style.setProperty('display', 'none', 'important');
      }
    }
    applyStyle(isDetail ? 'detail' : 'page');
    body.appendChild(style);
    window.dsNewsPreview = settings.local ? 'local' : ((settings.final || homeIsNew) ? '' : 'wordpress');

    if (isDetail) {
      const main = document.getElementById('main');
      if (main) {
        const back = document.createElement('p');
        back.className = 'ds-detail-back';
        const link = document.createElement('a');
        link.href = settings.local ? '/news.html' : dsHref('news.html');
        link.textContent = '← NEWS一覧へ戻る';
        back.appendChild(link);
        main.prepend(back);
      }
      if (!(settings.final || homeIsNew)) {
        document.querySelectorAll('#related-entries a[href], #pager-post-navi a[href]').forEach(a => {
          const url = new URL(a.href, location.href);
          if (url.hostname !== 'delicious-spy.com') return;
          if (settings.local) {
            a.href = '/news-detail/?url=' + encodeURIComponent(url.href);
          } else {
            url.searchParams.set('ds-preview', '1');
            a.href = url.href;
          }
        });
      }
    }
'''

SHARED_END = r'''
  }

  function start() {
    const run = () => {
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, {once: true});
      } else {
        init();
      }
    };
    if (!settings.local) homeReady.then(run);
    else run();
  }
  start();
})();
</script>
<!-- DELICIOUS×SPY 新デザイン 共通コード 終了 -->
'''


def common_content(final=False, local=False):
    css = (ROOT / 'theme.css').read_text(encoding='utf-8')
    js = (ROOT / 'theme.js').read_text(encoding='utf-8')
    common = '''
body.ds-wordpress #header-container,
body.ds-wordpress #header,
body.ds-wordpress #navi,
body.ds-wordpress #footer,
body.ds-wordpress .mobile-header-menu-buttons,
body.ds-wordpress #go-to-top{display:none!important}
body.ds-wordpress{margin-top:0!important;background:#fff!important}
body.ds-wordpress #container{width:100%!important;max-width:none!important;margin-left:0!important;margin-right:0!important;padding-left:0!important;padding-right:0!important}
body.ds-wordpress > header.site .logo,
body.ds-wordpress > footer.ds-footer .logo{height:auto;text-align:left}
body.ds-wordpress:not(.ds-detail) :is(#content,#content-in,#main,#main > article,#main > article > .entry-content){width:100%!important;max-width:none!important;margin:0!important;padding:0!important;border:0!important;float:none!important;box-shadow:none!important}
body.ds-wordpress:not(.ds-detail) #sidebar{display:none!important}
body.ds-wordpress:not(.ds-detail){color:var(--fg)}
'''
    pages = {}
    files = {}
    for name, (_, url) in PAGES.items():
        source = (ROOT / name).read_text(encoding='utf-8')
        match = re.search(r'<body\b[^>]*data-page="([^"]+)"', source)
        page_name = match.group(1) if match else 'top'
        pages[url] = page_name
        pages[root_url(url)] = page_name
        files[name] = page_slug(name)

    config = {
        'final': final,
        'local': local,
        'pages': pages,
        'files': files,
        'pageCss': css + common,
        'detailCss': detail_css() + common,
    }
    return (
        '<!-- DELICIOUS×SPY 新デザイン 共通コード 開始 -->\n<script>\n'
        + "(function () {\n  'use strict';\n"
        + '  if (window.dsSharedLoaded) return;\n'
        + '  window.dsSharedLoaded = true;\n'
        + '  const settings = ' + json.dumps(config, ensure_ascii=False)
        .replace('<', '\\u003c').replace('\u2028', '\\u2028').replace('\u2029', '\\u2029') + ';\n'
        + SHARED_START + js + '\n' + SHARED_END
    )


def fetch_official(url):
    context = ssl.create_default_context()
    if not context.get_ca_certs() and Path('/etc/ssl/cert.pem').exists():
        context.load_verify_locations('/etc/ssl/cert.pem')
    url = quote(url, safe=":/?#[]@!$&'()*+,;=%")
    request = Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urlopen(request, timeout=20, context=context) as response:
        final = urlsplit(response.geturl())
        if final.scheme != 'https' or final.netloc != 'delicious-spy.com':
            raise ValueError('公式サイト以外のページです')
        return response.read().decode('utf-8')


def local_news_detail(url=None):
    if not url:
        posts = json.loads(fetch_official(
            'https://delicious-spy.com/wp-json/wp/v2/posts?per_page=1&_fields=link'
        ))
        if not posts:
            raise ValueError('ニュースはありません')
        url = posts[0]['link']
    parsed = urlsplit(url)
    if parsed.scheme != 'https' or parsed.netloc != 'delicious-spy.com':
        raise ValueError('公式サイトのニュースを指定してください')
    source = fetch_official(url)
    body = re.search(r'<body\b[^>]*>', source)
    if not body or not re.search(r'\bsingle-post\b', body.group(0)):
        raise ValueError('ニュース詳細ページではありません')
    source = source.replace('</head>', common_content(local=True) + '</head>', 1)
    return source.replace('</body>', toolbar('common') + '</body>', 1)


COPY_JS = r'''
async function copyForWordPress(name, button) {
  const original = button.textContent;
  try {
    const response = await fetch('/wordpress/content/' + name, {cache: 'no-store'});
    if (!response.ok) throw new Error('生成できませんでした');
    const text = await response.text();
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      if (!ok) throw new Error('コピーできませんでした');
    }
    button.textContent = 'コピーしました';
  } catch (e) {
    button.textContent = 'コピーに失敗しました';
  }
  setTimeout(() => { button.textContent = original; }, 2000);
}
'''


def toolbar(name):
    return '''
<div id="local-wordpress-tools"></div>
<script>
(function () {
''' + COPY_JS + '''
  const host = document.getElementById('local-wordpress-tools');
  const root = host.attachShadow({mode: 'open'});
  root.innerHTML = '<style>' +
    ':host{position:fixed;right:12px;bottom:12px;z-index:1000}' +
    '.bar{display:flex;gap:8px;align-items:center;background:#111;color:#fff;padding:8px 10px;border-radius:8px;font:13px/1.4 Meiryo,sans-serif}' +
    'button{cursor:pointer;border:0;border-radius:4px;padding:6px 10px;background:#fff;color:#111;font:inherit}' +
    'a{color:#fff}</style>' +
    '<div class="bar"><button type="button">''' + ('共通コードをコピー' if name == 'common' else 'WordPress用にコピー') + '''</button><a href="/wordpress/">一覧</a></div>';
  const button = root.querySelector('button');
  button.addEventListener('click', () => copyForWordPress(''' + json.dumps(name) + ''', button));
})();
</script>
'''


def listing():
    rows = []
    for name, (label, url) in PAGES.items():
        rows.append(
            '<tr><td>' + html.escape(label) + '</td>'
            '<td><a href="https://delicious-spy.com' + url + '" target="_blank" rel="noopener">' + url + '</a></td>'
            '<td><a href="/' + name + '">プレビュー</a></td>'
            '<td><button type="button" data-name="' + name + '">コピー</button></td></tr>'
        )
    return '''<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>WordPress 貼り付け用</title>
<style>
body{font-family:Meiryo,sans-serif;margin:32px auto;padding:0 16px;max-width:900px;line-height:1.7;color:#161311}
table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid #ccc;padding:10px 8px;text-align:left}
button{cursor:pointer;padding:6px 14px;font:inherit}
</style></head><body>
<h1>WordPress 貼り付け用</h1>
<h2>1. 全ページ共通コード</h2>
<p>「Cocoon設定」→「アクセス解析・認証」の「ヘッド用コード」に貼り付けてください。すでにコードがある場合は、消さずに末尾へ追加します。更新するときは、「DELICIOUS×SPY 新デザイン 共通コード 開始」から「終了」までを置き換えてください。</p>
<p><button type="button" data-name="common">共通コードをコピー</button>　<a href="/news-detail/">ニュース詳細をプレビュー</a></p>
<details>
<summary>最終切り替え時に使う共通コード</summary>
<p>こちらに置き換えると、すべてのニュース詳細ページに常に新しいデザインが表示されます。通常の共通コードでも、公開トップが新しいデザインになった時点でニュース詳細は自動で切り替わります。リンク先は、いまの URL が <code>/preview/</code> 以下なら確認用ページ、公開後はサイト直下の新しいページです。</p>
<p><button type="button" data-name="common-final">常時表示用の共通コードをコピー</button></p>
</details>
<h2>2. 各固定ページの本文</h2>
<p>コピーした内容を、固定ページの「カスタムHTML」ブロックに貼り付けてください。デザインと共通のヘッダー・フッターは、上の共通コードから表示されます。本文中のリンクは相対パスです。確認中は <code>/preview/</code> 以下で動き、1/1 に親ページを外してサイト直下へ移したあとも、同じ本文のまま使えます。</p>
<p>旧公開ページの <code>/live/</code>、<code>/news/</code>、<code>/art-of-sound-entertainment/</code> はそのまま残します。新しい固定ページのスラッグは、貼り付けの前後で次のとおり変更してください。親ページは 1/1 の切り替えまで <code>preview</code> のままです。</p>
<ul>
<li>LIVE（ページ ID 1597）: スラッグを <code>live</code> から <code>schedule</code> へ。URL は <code>/preview/schedule/</code> になります。メニュー表示は LIVE のままです。</li>
<li>NEWS（ページ ID 1601）: スラッグを <code>news</code> から <code>topics</code> へ。URL は <code>/preview/topics/</code> になります。メニュー表示は NEWS のままです。</li>
<li>ART of SOUND entertainment.JAPAN（ページ ID 1620）: スラッグを <code>art-of-sound-entertainment</code> から <code>organization</code> へ。URL は <code>/preview/organization/</code> になります。メニュー表示は ORGANIZATION、ページ見出しは正式名称のままです。</li>
</ul>
<p>スラッグ変更前の <code>/preview/live/</code>、<code>/preview/news/</code>、<code>/preview/art-of-sound-entertainment/</code> は、変更するまで今までどおり開けます。変更後は新しい URL を使ってください。</p>
<table><thead><tr><th>ページ</th><th>WordPress の URL</th><th>確認</th><th>貼り付け用</th></tr></thead>
<tbody>''' + ''.join(rows) + '''</tbody></table>
<h2>3. お問い合わせページ</h2>
<p>確認用の固定ページを新しく作ります。タイトルは「お問い合わせ」、スラッグは <code>contact</code>、親ページは <code>preview</code> です。URL は <code>/preview/contact/</code> になります。</p>
<p>カスタムHTMLブロックではショートコードが動かないことがあるため、本文とフォームは分けて貼ります。</p>
<ol>
<li>上の一覧から「お問い合わせ」の本文をコピーし、「カスタムHTML」ブロックに貼る。</li>
<li>その下に「ショートコード」ブロックを追加し、次の Contact Form 7 を貼る。既存フォーム（id 303）のままです。送信先は変わりません。</li>
</ol>
<p><code>''' + html.escape(CONTACT_SHORTCODE) + '''</code>　<button type="button" data-name="contact-shortcode">ショートコードをコピー</button></p>
<p>Contact Form 7 のブロックで、今の問い合わせページと同じフォームを選んでも構いません。ローカルプレビューの入力欄は見た目確認用で、WordPress には貼りません。共通コードを更新すると、フォームが本文の位置へ移り、新しいヘッダー・フッターと枠線で表示されます。</p>
<script>''' + COPY_JS + '''
document.querySelectorAll('button[data-name]').forEach(button => {
  button.addEventListener('click', () => copyForWordPress(button.dataset.name, button));
});
</script></body></html>'''


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def send_text(self, text, content_type='text/html', head=False):
        data = text.encode('utf-8')
        self.send_response(200)
        self.send_header('Content-Type', content_type + '; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        if not head:
            self.wfile.write(data)

    def handle_page(self, head=False):
        path = urlsplit(self.path).path
        if path == '/wordpress' or path == '/wordpress/':
            self.send_text(listing(), head=head)
            return
        prefix = '/wordpress/content/'
        if path.startswith(prefix):
            name = path[len(prefix):]
            if name in PAGES:
                self.send_text(wordpress_content(name), 'text/plain', head=head)
            elif name == 'common':
                self.send_text(common_content(), 'text/plain', head=head)
            elif name == 'common-final':
                self.send_text(common_content(final=True), 'text/plain', head=head)
            elif name == 'contact-shortcode':
                self.send_text(CONTACT_SHORTCODE + '\n', 'text/plain', head=head)
            else:
                self.send_error(404)
            return
        if path in ('/news-detail', '/news-detail/'):
            query = parse_qs(urlsplit(self.path).query)
            try:
                source = local_news_detail(query.get('url', [None])[0])
            except (ValueError, OSError) as error:
                self.send_error(502, 'News preview unavailable')
                return
            self.send_text(source, head=head)
            return
        name = 'index.html' if path == '/' else path.lstrip('/')
        if name in PAGES:
            source = (ROOT / name).read_text(encoding='utf-8')
            source = re.sub(
                r'(<body\b[^>]*>)',
                lambda m: m.group(1) + '<script>window.dsNewsPreview="local";</script>',
                source,
                count=1,
            )
            self.send_text(source.replace('</body>', toolbar(name) + '</body>'), head=head)
            return
        if head:
            super().do_HEAD()
        else:
            super().do_GET()

    def do_GET(self):
        self.handle_page()

    def do_HEAD(self):
        self.handle_page(head=True)


if __name__ == '__main__':
    server = ThreadingHTTPServer(('127.0.0.1', 8766), partial(Handler, directory=str(ROOT)))
    print('プレビュー: http://127.0.0.1:8766/index.html')
    print('WordPress 貼り付け用: http://127.0.0.1:8766/wordpress/')
    server.serve_forever()
