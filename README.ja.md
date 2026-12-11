<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# 虾滑 · XiaHua

**ゲームプランナーのための AI Agent デスクトップワークベンチ**

マルチセッション AI アシスタント · オープンソース **Univer** 表計算ワークベンチ · ミリ秒横断検索＆競合防止テーブル編集 · 4大エンジン MCP · フローチャートキャンバス · ホットリロード対応スキル＆長期記憶

<p>
  <a href="README.md">简体中文</a> ·
  <a href="README.en.md">English</a> ·
  <strong>日本語</strong>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases"><img src="https://img.shields.io/badge/Release-v1.1.0-111827?style=flat-square" alt="Release v1.1.0" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-374151?style=flat-square" alt="Windows x64" />
  <a href="NOTICE"><img src="https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20(MIT)-2563EB?style=flat-square" alt="DeepSeek Harness" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution-D97706?style=flat-square" alt="License" /></a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>Windows インストーラーをダウンロード</strong></a> ·
  <a href="#クイックスタート">クイックスタート</a> ·
  <a href="Doc/ARCHITECTURE.md">アーキテクチャ</a> ·
  <a href="#ライセンスと商用利用">ライセンス・商用利用</a>
</p>

<br />

<img src="docs/images/quickstart-guide.png" alt="XiaHua ワークスペース構成とクイックガイド" width="92%" />

</div>

---

## 主な機能

| モジュール | 特徴 |
|---|---|
| **独立テーブルワークベンチ** | 純粋オープンソースの **Univer Preset** で構築。チャット画面と完全分離されており、画面を切り替えても編集状態やスクロール位置を保持。担当者別「自分のみ表示」フィルタ、最近開いたファイル、外部変更の自動リロードに対応。 |
| **高速横断検索＆安全編集** | 差分インデックスで複数マスターデータ（Excel / CSV）の ID・外部キー参照をミリ秒で検索。AI による書き換えは **3重の競合防止ガード**（エディタ未保存ロック検知・楽観的 `mtimeMs` 検証・事前バックアップ＆アトミック保存）を通過し、チャット内の差分カードからワンクリックで元に戻せます。 |
| **4大ゲームエンジン＆ブランチ同期** | **Unreal Engine 5.8/5.9 · Unity · Godot 4 · Cocos Creator 3.8+** を自動判別し、`on-demand` 読込の MCP コネクタをプリセット。複数ブランチ環境を左サイドバーへ自動固定し、上部バーのボーダーレス・ドロップダウンから即座に切替可能。 |
| **スキル工房＆長期記憶 (AutoDream)** | 9 種類のプランナー・エンジン向けスキルを標準搭載。`.zip` 安全インポート、オンライン編集、再起動不要の `/` 補完に対応。階層型 Markdown 記憶と毎日の自動整理（**AutoDream**）を内蔵。 |
| **フローチャート・ブラウザ・無料検索** | 右サイドバーの **React Flow** 汎用フローチャート（AI 自動生成・自動整列・Mermaid/PNG 出力）、内蔵ブラウザ＋ローカル Chrome/Edge Playwright MCP、API キー不要のマルチエンジン検索を搭載。 |
| **環境構築不要のオールインワン** | 独立した Node 24 と最適化ランタイムを同梱。Node.js / Git 未導入の Windows PC でもそのまま起動でき、約 6 秒の高速起動・タスクトレイ常駐・GitHub Releases 自動更新に対応。 |

---

## 画面プレビュー

### 1. 独立 Univer テーブルワークベンチ＆競合防止編集
右サイドバーのテーブル一覧からダブルクリックで `.xlsx / .xlsm / .csv / .tsv` を即座に表示・編集。エディタ上に未保存の変更がある場合、AI の書き込みを自動ブロックして確認を促します。

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="独立 Univer テーブルワークベンチ" width="90%" />
</div>

### 2. マルチブランチ環境＆4大ゲームエンジン MCP
プロジェクトフォルダを指定するだけでゲームエンジンを自動検出し、トークン消費を抑える `on-demand` MCP 接続とブランチ別ワークスペースをシームレスに管理できます。

<div align="center">
  <img src="docs/images/settings-engine.png" alt="ゲームプロジェクトとエンジン MCP 設定" width="90%" />
</div>

### 3. ネイティブ・スキル管理（再起動不要のホットリロード）
ビルトインおよびカスタム `SKILL.md` の有効化・手動 `/` 限定切替・`.zip` 検証インポート・直接編集をまとめて管理できます。

<div align="center">
  <img src="docs/images/skills-manager.png" alt="ネイティブスキル管理画面" width="90%" />
</div>

---

## アーキテクチャ概要

**DeepSeek Harness (`dsh` / Cordis マイクロカーネル)** を基盤とし、**アップストリームのソースコードには一切手を加えず**、すべての拡張機能を独立プラグインとしてマウントしています。

```mermaid
flowchart LR
  Shell["Electron シェル<br/>トップバー / ブランチ切替 / トレイ常駐"] --> DSH["DeepSeek Harness ランタイム<br/>セッション / プラグイン / スケジュール / Office"]
  Shell --> Univer["独立 Univer ワークベンチ<br/>自分のみ表示 / 履歴 / 未保存ロック"]
  DSH --> P1["テーブル統合プラグイン<br/>横断インデックス / 安全編集 / 差分取消"]
  DSH --> P2["エンジン＆ブランチ連携<br/>UE·Unity·Godot·Cocos MCP / 同期"]
  DSH --> P3["プランナー拡張<br/>スキル管理 / フローチャート / ブラウザ / 検索"]
  DSH --> P4["記憶＆アップデート<br/>Markdown 記憶 / AutoDream / Releases"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>設定・スキル・記憶・キャッシュ"]
```

詳細は [Doc/ARCHITECTURE.md](Doc/ARCHITECTURE.md) をご覧ください。

---

## クイックスタート

### 方法 1：Windows インストーラーで導入（推奨）

1. [**Releases ページ**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest) から最新の Windows インストーラー（例：`XiaHua-1.1.0-Setup-win-x64.exe`）をダウンロードします。
2. インストーラーを実行して起動します（**Node.js や Git の事前導入は不要**）。
3. 左下の **「設定 → モデル」** でお使いの LLM API キーを設定し、**「設定 → ゲームプロジェクト」** でマスターデータのフォルダを指定すればすぐ使い始められます。

> 設定・カスタムスキル・長期記憶・履歴はすべて `%APPDATA%\XiaHua\` に保存され、今後のアップデートでも引き継がれます。

### 方法 2：ソースコードからの起動・ビルド

前提環境：Node.js 24+、Git

```powershell
# 1. サブモジュールを含めてクローン
git clone --recurse-submodules https://github.com/gumustudio/XiaHuaAgentForGameDesigner.git
cd XiaHuaAgentForGameDesigner\MainBranche

# 2. DeepSeek Harness ランタイムをビルド
cd deepseek-harness
npx.cmd -y pnpm@11.28.5 install
$env:DSH_EXPERIMENTAL_TYPESCRIPT_COMPILER = "1"
.\node_modules\.bin\pnpm.cmd run build:artifacts
cd ..

# 3. デスクトップアプリを起動
.\start-desktop.bat

# Windows インストーラーをビルドする場合：
cd xiahua-desktop
npm install
npm run dist:win
```

---

## ライセンスと商用利用

Copyright © 2026 **gumustudio**. All Rights Reserved.

本プロジェクトは **「非商用クレジット表記ソース公開＋商用有償ライセンス」のデュアルライセンス** を採用しています（全文は [LICENSE](LICENSE)、サードパーティ OSS 表記は [NOTICE](NOTICE) を参照してください）。

| 利用区分 | 条件 |
|---|---|
| 個人の学習・研究・非営利での評価やデモ | **無料**（著作権表示およびライセンス文書の保持が必要） |
| 非商用での改変および**オープンソース公開** | **無料**（`gumustudio` および元リポジトリへの明確なクレジット表記と、同等の非商用条件の継承が必須。MIT/Apache 等への再ライセンス不可） |
| 企業・ゲームスタジオ・制作会社における商用開発・運用 | **事前の有償商用ライセンス契約が必要** |
| 販売・再配布・SaaS 提供・クローズド商用製品への組み込み | **事前の有償商用ライセンス契約が必要** |

- **商用ライセンスのお問い合わせ**：[商用ライセンス相談 Issue を作成](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
- **非商用オープンソース派生時の表記例**：
  > 本プロジェクトは [gumustudio/XiaHuaAgentForGameDesigner（XiaHua）](https://github.com/gumustudio/XiaHuaAgentForGameDesigner) をベースに開発されており、元プロジェクトの非商用クレジット表記ライセンスに従います。商用利用には原著作権者 `gumustudio` の許諾が必要です。
