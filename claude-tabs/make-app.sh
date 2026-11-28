#!/bin/bash
# ダブルクリックで起動できる「Claude Tabs.app」を生成する。
# この .app は app/ フォルダの Electron を起動するだけの小さなランチャーで、
# コードを直しても再生成は不要（常に最新のコードで起動する）。
# claude-tabs フォルダを移動した場合は、このスクリプトを再実行すること。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
ELECTRON="$ROOT/app/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
APP="$ROOT/Claude Tabs.app"

if [ ! -x "$ELECTRON" ]; then
  echo "Electron が見つかりません。先に: cd \"$ROOT/app\" && npm install" >&2
  exit 1
fi

rm -rf "$APP"
# 注意: cd や && を付けない。「A && B &」だと A && B 全体がサブシェルとして残り、
# do shell script の出力パイプを握り続けるため、ランチャーが「応答なし」のまま終了しなくなる。
# 単純な 1 コマンドを &（リダイレクト付き）で起動すれば、シェルは残らない。
osacompile -o "$APP" -e "do shell script \"nohup '$ELECTRON' '$ROOT/app' > /dev/null 2>&1 &\""
echo "作成しました: $APP"
