# Claude Tabs

複数のプロジェクト・複数の会話を 1 つの窓でタブ管理する Claude Code クライアント。

## 起動

- ダブルクリック: `Claude Tabs.app`（初回のみ `./make-app.sh` で生成。Dock に置いても使える）
- ターミナル: `cd app && npm start`

`Claude Tabs.app` は `app/` を起動するだけのランチャー。コードを直しても再生成は不要。
`claude-tabs` フォルダを移動した場合は `./make-app.sh` を再実行する。

## 設定

- プロジェクト一覧: `~/.claude-tabs/config.json`
- 開いているタブの保存先: `~/.claude-tabs/state.json`

## キー操作

- Enter: 改行
- ⌘+Enter / Ctrl+Enter: 送信
