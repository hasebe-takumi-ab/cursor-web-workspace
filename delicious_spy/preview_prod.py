#!/usr/bin/env python3
"""prod をローカルで表示し、同じファイルから WordPress 貼り付け用の内容を作る。

起動: python3 delicious_spy/preview_prod.py
プレビュー: http://127.0.0.1:8766/index.html
貼り付け用: http://127.0.0.1:8766/wordpress/
"""
import html
import json
import re
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent / 'prod'

# ファイル名: (表示名, WordPress の URL)
PAGES = {
    'index.html': ('TOP', '/preview/'),
    'profile.html': ('ABOUT', '/preview/about/'),
    'live.html': ('LIVE', '/preview/live/'),
    'discography.html': ('MUSIC', '/preview/music/'),
    'news.html': ('NEWS', '/preview/news/'),
    'youtube.html': ('YOUTUBE', '/preview/youtube/'),
    'vo.html': ('池田 華桜', '/preview/vo/'),
    'gt.html': ('富井 龍介', '/preview/gt/'),
    'ba.html': ('HIRO', '/preview/ba/'),
    'dr.html': ('HiKaRu', '/preview/dr/'),
}

LINK = re.compile(
    r'(?<=[\'"])(' + '|'.join(re.escape(name) for name in PAGES) + r')(?=[\'"#?])'
)


def rewrite(text):
    return LINK.sub(lambda m: PAGES[m.group(1)][1], text)


def wordpress_content(name):
    source = (ROOT / name).read_text(encoding='utf-8')
    body = re.search(r'<body\b([^>]*)>(.*)</body>', source, re.S)
    if not body:
        raise ValueError(f'{name}: body が見つかりません')
    page = re.search(r'data-page="([^"]+)"', body.group(1))
    page_name = page.group(1) if page else 'top'
    inner = re.sub(r'\s*<script src="theme\.js(?:\?[^"]*)?"></script>\s*', '\n', body.group(2))
    css = (ROOT / 'theme.css').read_text(encoding='utf-8')
    js = (ROOT / 'theme.js').read_text(encoding='utf-8')
    return (
        '<style>\n' + css + '\n</style>\n'
        + f'<script>document.body.dataset.page={json.dumps(page_name)};</script>\n'
        + rewrite(inner).strip() + '\n'
        + '<script>\n' + rewrite(js) + '\n</script>\n'
    )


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
    '<div class="bar"><button type="button">WordPress用にコピー</button><a href="/wordpress/">一覧</a></div>';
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
<p>コピーした内容を、固定ページの「カスタムHTML」ブロックに貼り付けてください。CSS と JS も含まれています。</p>
<table><thead><tr><th>ページ</th><th>WordPress の URL</th><th>確認</th><th>貼り付け用</th></tr></thead>
<tbody>''' + ''.join(rows) + '''</tbody></table>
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
            else:
                self.send_error(404)
            return
        name = 'index.html' if path == '/' else path.lstrip('/')
        if name in PAGES:
            source = (ROOT / name).read_text(encoding='utf-8')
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
