<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# 虾滑 · XiaHua

**ゲームプランナー向け AI Agent デスクトップワークベンチ**

**マルチセッション企画アシスタント** · **Univer スプレッドシート** · **競合防止テーブル編集** · **ビジュアル知識ベース** · **4 大ゲームエンジン MCP** · **フローチャート** · **ホットリロードスキル＆長期記憶**

<p>
  <a href="README.md">简体中文</a> ·
  <a href="README.en.md">English</a> ·
  <strong>日本語</strong>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases"><img src="https://img.shields.io/badge/Release-v1.1.1-111827?style=flat-square" alt="Release v1.1.1" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-374151?style=flat-square" alt="Windows x64" />
  <a href="NOTICE"><img src="https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20(MIT)-2563EB?style=flat-square" alt="DeepSeek Harness" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution-D97706?style=flat-square" alt="License" /></a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>Windows インストーラーをダウンロード（約 30 秒高速導入）</strong></a> ·
  <a href="#画面ギャラリー">画面ギャラリー</a> ·
  <a href="#クイックスタート">クイックスタート</a> ·
  <a href="Doc/ARCHITECTURE.md">アーキテクチャ</a> ·
  <a href="#ライセンスと商用利用">ライセンス</a>
</p>

<br />

<img src="docs/images/hero-workspace.png" alt="XiaHua AI ゲームプランナーワークベンチ" width="96%" />

<sub>3 ペイン構成：左ブランチ＆ナビゲーション · 中央 AI 安全テーブル編集 · 右プロジェクトテーブルツリー</sub>

</div>

---

## 主な特徴

| モジュール | 主な機能 |
|---|---|
| **独立 Univer テーブル作業台** | オープンソース **Univer Preset** 採用。チャットと独立稼働し複数タブ・「自分の担当行のみ」フィルタ・最近開いた履歴・外部変更の自動リロードに対応 |
| **高速横断検索＆安全編集** | 増分クロス表インデックスで ID / 参照を即座に検索。未保存ロック・楽観的ベースライン・自動バックアップの 3 重保護とフィールド単位 Diff / ワンクリックロールバックを搭載 |
| **ビジュアル知識ベース** | 内蔵ガイド・個人知識ベース・ブランチ連動ドキュメントの 3 層構成。第 0 層に `INDEX.md` のみ常駐し、質問時にアウトラインから必要章のみ読み込む**段階的開示**でトークン消費を抑制 |
| **4 大エンジン MCP＆ブランチ同期** | **Unreal 5.8/5.9 · Unity · Godot 4 · Cocos Creator 3.8+** を自動検出し、`on-demand` MCP 接続をプリセット。複数ブランチをサイドバーへ自動同期 |
| **ホットリロードスキル＆長期記憶** | 企画・エンジン向け 9 種の内蔵スキル、`.zip` インポート＆再起動不要の `/` 補完。Markdown 長期記憶と毎日の **AutoDream** 自動整理に対応 |
| **フローチャート＆内蔵ブラウザ** | **React Flow** による Boss AI 状態遷移図・ゲームループ設計（`dagre` 自動整列・Mermaid / PNG 出力）、内蔵ブラウザと API キー不要のマルチ検索を統合 |
| **すぐ使える Windows 体験** | Node 24 同梱の高速ワンステップインストーラー（実測約 30 秒）、ライト/ダーク完全対応、GitHub Releases 自動更新チェックを標準搭載 |

---

## 画面ギャラリー

### 1. 独立 Univer スプレッドシート作業台
右サイドバーのテーブルツリーから `.xlsx / .xlsm / .csv / .tsv` をダブルクリックで即編集。担当者フィルタ「只看自己」と AI 編集時の安全ロックに対応します。

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="Univer テーブルワークベンチ" width="94%" />
</div>

### 2. ビジュアルフォルダ知識ベース · ライト / ダーク対応
固定表示の `INDEX.md`（トークン上限監視・ワンクリック同期）と 3 層フォルダ管理、数式・表プレビュー、右側の H1–H3 アウトラインを備え、ライト/ダーク両テーマにネイティブ対応しています。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/knowledge-workbench.png" alt="ビジュアル知識ベース（ライト）" width="100%" />
      <sub><strong>ライトモード</strong> · 3 層フォルダツリー・プレビュー＆章アウトライン</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/dark-mode-showcase.png" alt="ビジュアル知識ベース（ダーク）" width="100%" />
      <sub><strong>ダークモード</strong> · ワークベンチ全体で統一されたダークテーマ</sub>
    </td>
  </tr>
</table>

### 3. AI 協働フローチャート＆状態遷移図キャンバス
チャットと左右分割で Boss AI 状態遷移図やゲームサイクルを共同設計。`dagre` 自動整列と Mermaid / PNG 出力に対応します。

<div align="center">
  <img src="docs/images/flowchart-canvas.png" alt="Boss AI 状態遷移図フローチャート" width="94%" />
</div>

### 4. 4 大ゲームエンジン MCP ＆ ネイティブスキル管理

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/settings-engine.png" alt="マルチブランチとエンジン MCP 設定" width="100%" />
      <sub><strong>ブランチ＆エンジン MCP</strong> · UE / Unity / Godot / Cocos を自動認識</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/skills-manager.png" alt="ネイティブスキル管理" width="100%" />
      <sub><strong>スキル管理</strong> · 9 種の内蔵スキルと `/` 即時ホットリロード</sub>
    </td>
  </tr>
</table>

<details>
<summary><strong>クリックして表示：インタラクティブ・クイックスタートガイド</strong></summary>
<br />
<div align="center">
  <img src="docs/images/quickstart-guide.png" alt="クイックスタートガイド" width="90%" />
</div>
</details>

---

## 全体アーキテクチャ

**DeepSeek Harness (`dsh` / Cordis)** 上に**アップストリーム無改変**のプラグイン構成で実装されています。

```mermaid
flowchart LR
  Shell["Electron シェル<br/>トップバー / ブランチ切替 / トレイ"] --> DSH["DeepSeek Harness コア<br/>セッション / プラグイン / 定期実行 / Office"]
  Shell --> Univer["独立 Univer 作業台<br/>担当行フィルタ / 履歴 / 競合ロック"]
  DSH --> P1["テーブル機能群<br/>横断検索 / 安全編集 / Diff 復元"]
  DSH --> P2["知識ベース＆長期記憶<br/>3 層構成 / 段階的開示 / AutoDream"]
  DSH --> P3["ゲームエンジン＆環境<br/>UE·Unity·Godot·Cocos MCP / ブランチ同期"]
  DSH --> P4["企画拡張エコシステム<br/>スキル / フローチャート / ブラウザ / 検索"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>設定 · 知識ベース · スキル · 記憶 · キャッシュ"]
```

---

## クイックスタート

### 方法 1：Windows インストーラー（推奨）

1. [**Releases ページ**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest) から最新の Windows インストーラー（例：`XiaHua-1.1.1-Setup-win-x64.exe`）をダウンロードします。
2. インストーラーを実行して起動します（**Node.js や Git の事前導入は不要**、約 30 秒で導入完了）。
3. **「設定 → モデル」** で任意の互換 LLM API キーを入力し、**「設定 → ゲームプロジェクト」** で企画テーブルのフォルダを指定すればすぐ利用できます。

---

## ライセンスと商用利用

Copyright © 2026 **gumustudio**. All Rights Reserved.

本プロジェクトは **「非商用ソース公開 ＋ 商用有料ライセンス」** のデュアルライセンスを採用しています（詳細は [LICENSE](LICENSE) および [NOTICE](NOTICE) を参照）：

| 利用形態 | 条件 |
|---|---|
| 個人学習・研究・非営利デモ | **無料**（著作権表示とライセンス文書の保持が必要） |
| 非商用での改変・オープンソース公開 | **無料**（`gumustudio` および元リポジトリの明記と同一非商用条件の継承が必須） |
| 企業・ゲームスタジオ・外注先での商用開発および実務利用 | **事前の有償商用ライセンス契約が必要** |
| 販売・再配布・SaaS 提供・クローズド製品への組込 | **事前の有償商用ライセンス契約が必要** |

- **商用ライセンスのお問い合わせ**：[Commercial License Issue](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
