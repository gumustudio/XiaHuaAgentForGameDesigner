<div align="center">

<img src="MainBranche/xiahua-desktop/assets/icons/xiahua-128.png" alt="XiaHua" width="76" height="76" />

# 虾滑 · XiaHua

**ゲームプランナーのために設計されたネイティブ AI Agent デスクトップワークベンチ**

汎用 AI の **「スクリプト上書きによる Excel 破損・全表読み込みのトークン爆発・未保存編集の無断上書き」** を解消し、  
従来の分断された **「Excel データ表・仕様書・状態遷移図・参考 Wiki・ゲームエンジン」** を 1 つの作業台へ統合

<p>
  <a href="README.md">简体中文</a> ·
  <a href="README.en.md">English</a> ·
  <strong>日本語</strong>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases"><img src="https://img.shields.io/badge/Release-v1.2.3-111827?style=flat-square" alt="Release v1.2.3" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%20x64-374151?style=flat-square" alt="Windows x64" />
  <a href="NOTICE"><img src="https://img.shields.io/badge/Runtime-DeepSeek%20Harness%20v0.3-2563EB?style=flat-square" alt="DeepSeek Harness v0.3" /></a>
  <img src="https://img.shields.io/badge/Tables-Univer%20v1.7%20%2B%20Lossless%20OOXML-059669?style=flat-square" alt="Univer v1.7 + Lossless OOXML" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Non--Commercial%20%2B%20Attribution-D97706?style=flat-square" alt="License" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/NO%20CLAUDE-MITNC--1.0%20Excluded-DC2626?style=flat-square" alt="NO CLAUDE / MITNC-1.0" /></a>
</p>

<p>
  <a href="https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest"><strong>Windows インストーラーをダウンロード（約 30 秒高速導入）</strong></a> ·
  <a href="#なぜ通常の-excelでも汎用-ai-agentでもないのか">なぜ XiaHua か</a> ·
  <a href="#6-つの独自ハイライト">独自ハイライト</a> ·
  <a href="#マイクロカーネル設計">アーキテクチャ</a> ·
  <a href="#クイックスタート">クイックスタート</a> ·
  <a href="#ライセンスと商用利用">ライセンス</a>
</p>

<br />

<img src="docs/images/hero-workspace.png" alt="XiaHua ゲームプランナー作業台：横断外部キー検索・無損失テーブル編集・ビジュアル Diff カード" width="96%" />

<sub>自然言語で複数テーブルの外部キー照合と無損失編集を実行 · チャット内にフィールド単位の Diff カードとワンクリック復元を表示 · 右側に企画テーブルツリーをリアルタイム連動</sub>

</div>

---

## なぜ「通常の Excel」でも「汎用 AI Agent」でもないのか？

実際のゲーム開発現場において、プランナーは 2 つの課題に直面しています：

- **従来の「Excel ＋ 複数ツール分断」ワークフローの限界**：仕様書は Word/Notion、状態遷移図は Draw.io、数値データは数十個の巨大 Excel ファイルで `VLOOKUP` に頼り、最後にゲームエンジンで確認——**テーブル横断の外部キー漏れ、共同編集シートでの担当行探し、ブランチ切り替え時の誤編集、保存後の変更箇所追跡の難しさ**が常態化しています。
- **汎用チャット / コーディング AI Agent（ChatGPT / Cursor / Claude Code 等）のミスマッチ**：コードやプレーンテキスト向けに作られた汎用 Agent は、複雑な `.xlsx` に対して Python スクリプトでファイル全体を上書きしがちです——**コンバータが依存するセルコメント・入力規則ドロップダウン・数式・ウィンドウ枠固定・独自 XML を一瞬で破壊し、外部キー網が見えず ID を捏造（または全表読み込みでトークン爆発）し、プランナーの未保存編集を裏で無断上書きしてしまいます**。

**XiaHua（虾滑）** は、ゲームプランナーの実務パイプラインに合わせて検索・排他制御・UI を根本から設計しています：

| プランナーの頻出課題 | 従来の Excel ＋ 手作業フロー | 汎用チャット / コーディング AI Agent | XiaHua（ゲームプランナー専用作業台） |
|---|---|---|---|
| **1. 複雑な `.xlsx` 保全とコンバータ互換** | 書式は安全だが大量調整や横断確認が遅い | スクリプトの全体上書きでコメント・入力規則・数式・独自 XML が消えビルドエラーに | **OOXML 無損失パッチ書込**：ZIP 内の対象セル XML のみ局所更新し、コメント・入力規則・数式・書式を 100% 保持。生スクリプトの上書きを `tools.guard` で遮断 |
| **2. 数百テーブルの外部キー追跡** | 十数枚のシートを手動 `Ctrl+F` し参照漏れが発生 | バイナリ `.xlsx` を扱えず ID 捏造または全表読込でトークン上限超過 | **ミリ秒横断増分インデックス**：数百シートを増分索引化し全表の主キー/外部キー参照を即座に特定。複数行の日英/中英複合ヘッダーに標準対応 |
| **3. 人と AI の同時・連続テーブル編集** | 完全手作業（AI 協働なし） | バックグラウンドで無断上書きし、編集中の未保存データが消失 | **Univer × AI 競合防止協働**：プロセス間排他ロック、入力中/未保存ロック（`isEditing / isDirty`）、**3-Way セル単位自動マージ**（別行は自動統合、同一セル競合は確認表示） |
| **4. 変更レビュー・提案とロールバック** | 保存後に変更セルの比較が困難 | テキストログのみで確認しづらく、ファイル単位の復元で人間の後続編集まで消える | **フィールド単位 Diff カード ＋ 外科的ロールバック**：編集前の数値提案プレビューと編集後 Diff を視覚表示。AI 変更セルのみ復元し人間の後続保存を保持 |
| **5. 巨大共有表 ＆ マルチブランチ管理** | 毎回担当者フィルタを手動設定、ブランチ誤編集のリスク | 担当者列や開発ブランチの概念がない | **データ非改変「自分の担当行のみ」フィルタ** ＋ **トップバー 1 クリックブランチ切替**（ワークスペース・テーブルツリー・仕様書を一括連動） |
| **6. 大量の仕様書 ＆ セッション横断記憶** | 長文ドキュメントを手動検索、ルール共有コストが高い | 全文書投入で高コスト＆精度低下、新規チャットごとにルールを忘却 | **3 段階プログレッシブ開示知識ベース**（常駐は ≤3.5KB の `INDEX.md` のみ、見出し骨格から必要章だけ読込・リポジトリ汚染ゼロ）＋ **AutoDream 自動記憶整理** |
| **7. Web 資料調査 ＆ ゲームエンジン連携** | ブラウザ・Excel・エンジン間を手動コピー＆ペースト | ヘッドレスクローラは要ログイン Wiki に入れず、エンジンとも分断 | **独立・永続ログイン実ブラウザ作業台**（Univer と同階層の独立ページ・ネイティブ CDP 操作・Web 表の 1 クリック抽出・人間引き継ぎ）＋ **4 大エンジン `on-demand` MCP** |

---

## 6 つの独自ハイライト

### 1. 無損失保全 × 競合ゼロの「デュアル・スプレッドシートエンジン」

**対話型テーブル編集 AI** と **独立オープンソース Univer v1.6 作業台** を緊密に統合（チャットとテーブル画面を切り替えても複数タブ・選択範囲・スクロール位置を完全維持）：

- **XLSX 無損失 XML 書き戻し**：`.xlsx / .xlsm` 内の `sheet*.xml` と `sharedStrings.xml` を最小単位でパッチ更新し、コメント・入力規則・条件付き書式・固定枠・数式を一切壊しません。
- **3-Way セルマージ ＆ リアルタイム入力保護**：Univer で 5 行目、AI が 12 行目を編集しても `Ctrl+S` で**セル単位の 3-Way 無損失マージ**を実行。セル入力中（`isEditing`）や未保存変更（`isDirty`）がある場合は AI 書込を自動ブロックして確認を求めます。
- **「自分の担当行のみ（只看自己）」フィルタ**：担当者列を自動認識し、実データを一切変更せず表示レイヤーのみで担当行を絞り込みます。

<div align="center">
  <img src="docs/images/tables-workbench.png" alt="独立 Univer スプレッドシート作業台" width="94%" />
</div>

### 2. トークン節約・リポジトリ汚染ゼロの「3 段階開示知識ベース ＆ AutoDream 長期記憶」

- **第 0 → 1 → 2 層の段階的ドリルダウン**：起動時は 3.5KB 以下の総合入口 `INDEX.md`（第 0 層）のみ常駐。質問に応じて H1–H4 章アウトライン（第 1 層）から対象セクション（第 2 層）だけを正確に読み込みます。
- **3 層仮想フォルダとゼロ汚染キャッシュ**：内蔵ガイド・個人知識ベース・ブランチ連動の外部仕様書フォルダを統合し、キャッシュはすべて `%APPDATA%\XiaHua\` に隔離保存します。
- **AutoDream 夜間自動記憶整理**：プロジェクト規約・指摘された教訓・好みを階層化 Markdown に蓄積し、毎日自動で重複統合と古いメモのアーカイブを行います。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/knowledge-workbench.png" alt="ビジュアル知識ベース（ライト）" width="100%" />
      <sub><strong>ライトモード</strong> · 総合入口トークン監視・3 層ツリー・AI 第 1 層章アウトライン</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/dark-mode-showcase.png" alt="ビジュアル知識ベース（ダーク）" width="100%" />
      <sub><strong>ダークモード</strong> · 作業台全体で 1:1 同期するネイティブダークテーマ</sub>
    </td>
  </tr>
</table>

### 3. ヘッドレスのブラックボックスを排した「独立実ブラウザ作業台 ＋ CDP 視覚操作」

- **Univer と同階層のフル画面実 Chromium 作業台**：トップバーから独立ページとして即座に切り替え可能。チャット画面を圧迫せず、タブ・スクロール状態・社内 Wiki 等のログイン Cookie をそのまま永続保持します。
- **非干渉バックグラウンド操作と人間引き継ぎ**：チャット中も裏でネイティブ CDP 操作・マルチモーダル画面認識・**Web 内 `<table>` の Markdown / JSON 1 クリック抽出**を実行し、トップバーのアイコンで状態を通知。ログインや認証画面では自動一時停止し、ブラウザ画面に切り替えてそのまま人間が引き継げます。

<div align="center">
  <img src="docs/images/browser-copilot.png" alt="独立実ブラウザ作業台と AI CDP 操作" width="94%" />
</div>

### 4. AI リアルタイム更新 ＆ 緑ドット通知付き「独立フローチャート作業台」

Univer やブラウザと同階層のフル画面 **React Flow** 作業台を搭載。チャットで仕様を伝えるだけで Boss の多段階 AI 状態遷移図やゲームループを `.flow.json` として生成・更新し、裏で `dagre` 自動整列とリアルタイム描画を行ってトップバーのアイコンに**緑の更新ドット**を点灯します。**Mermaid** コピーや高解像度 **PNG** 出力にワンクリックで対応します。

<div align="center">
  <img src="docs/images/flowchart-canvas.png" alt="独立フル画面 Boss AI 状態遷移図フローチャート作業台" width="94%" />
</div>

### 5. 4 大ゲームエンジン `on-demand` MCP 直結 ＆ 自己進化するスキル工房

- **エンジン自動認識 ＆ オンデマンド MCP**：プロジェクトルートから **Unreal Engine 5.8/5.9 · Unity · Godot 4 · Cocos Creator 3.8+** を自動検出し、1,000 個超のツール定義でコンテキストを圧迫しない **`on-demand` 遅延ロード**で接続します。
- **9 種の内蔵スキル ＋ 自己プラグイン開発**：企画・4 大エンジン用スキルに加え、XiaHua 自身の新プラグインを AI に開発させる **`xiahua-plugin-dev`** を標準搭載。`.zip` 導入や `/` 即時ホットリロードに対応します。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/images/settings-engine.png" alt="マルチブランチと 4 大エンジン MCP 設定" width="100%" />
      <sub><strong>マルチブランチ＆エンジン MCP</strong> · UE / Unity / Godot / Cocos を自動認識</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/images/skills-manager.png" alt="ネイティブスキル管理工房" width="100%" />
      <sub><strong>ネイティブスキル工房</strong> · 再起動不要で `/` 補完へ即時反映</sub>
    </td>
  </tr>
</table>

### 6. 約 30 秒で導入完了するオールインワン Windows デスクトップ体験

Node 24 同梱の高速ワンステップインストーラーにより **Node.js / Python / Git の事前導入は一切不要**（約 30 秒で導入完了）。すべての設定・知識ベース・スキル・記憶は `%APPDATA%\XiaHua\` に保存され、GitHub Releases からのアップデートでもデータは安全に引き継がれます。

<details>
<summary><strong>クリックして展開：ワークベンチ画面構成ガイド</strong></summary>
<br />
<div align="center">
  <img src="docs/images/quickstart-guide.png" alt="クイックスタート画面構成ガイド" width="90%" />
</div>
</details>

---

## マイクロカーネル設計

**DeepSeek Harness (`dsh` v0.3 / Cordis)** 上に**アップストリーム無改変**の宣言的プラグインとして構築されています：

```mermaid
flowchart LR
  Shell["Electron デスクトップシェル<br/>ブランチ切替 · トレイ · ネイティブ CDP 制御"] --> DSH["DeepSeek Harness コア (v0.3)<br/>セッション · 企画モード · 定期実行 · Office"]
  Shell --> Univer["独立 Univer 作業台 (v1.6)<br/>担当行フィルタ · 3-Way マージ · 緑ドット通知"]
  Shell --> Flowchart["独立フローチャート作業台<br/>AI リアルタイム更新 · Dagre · 緑ドット通知"]
  Shell --> Browser["独立実ブラウザ作業台<br/>ログイン保持 · ネイティブ CDP · 緑ドット通知"]
  DSH --> P1["テーブル機能群<br/>高速横断索引 · 無損失 OOXML · 外科的 Diff"]
  DSH --> P2["知識ベース＆長期記憶<br/>3 層仮想フォルダ · 段階的開示 · AutoDream"]
  DSH --> P3["4 大エンジン＆環境<br/>UE · Unity · Godot · Cocos On-Demand MCP"]
  DSH --> P4["企画拡張エコシステム<br/>ホットリロードスキル · React Flow · 検索"]
  P1 & P2 & P3 & P4 --> Data["%APPDATA%/XiaHua/<br/>設定 · 知識ベース · スキル · 記憶 · バックアップ"]
```

---

## クイックスタート

1. [**GitHub Releases**](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/releases/latest) から最新の Windows インストーラー（例：`XiaHua-1.2.3-Setup-win-x64.exe`）をダウンロードします。
2. 実行して約 30 秒で起動（事前環境構築は不要）。
3. **「設定 → モデル」** で任意の互換 LLM API キーを設定し、**「設定 → ゲームプロジェクト」** で企画テーブルフォルダを指定すればすぐ利用開始できます。

---

## ライセンスと商用利用

Copyright © 2026 **gumustudio**. All Rights Reserved.

本プロジェクトは **「非商用ソース公開（NO CLAUDE 除外条項付き）＋ 商用有料ライセンス」** のデュアルライセンスを採用しています（詳細は [LICENSE](LICENSE) および [NOTICE](NOTICE) を参照）：

| 利用形態 | 条件 |
|---|---|
| 個人学習・研究・非営利デモおよび評価 | **無料**（除外対象者を除く。著作権表示とライセンス文書の保持が必要） |
| 非商用での改変・オープンソース公開 | **無料**（`gumustudio` と元リポジトリの明記、および同一の非商用制限・NO CLAUDE 除外条項の継承が必須） |
| 企業・ゲームスタジオ・外注先での商用開発および実務利用 | **事前の有償商用ライセンス契約が必要** |
| 販売・再配布・SaaS 提供・クローズド製品への組込 | **事前の有償商用ライセンス契約が必要** |
| **Anthropic, PBC および関連会社**（Claude / Claude Code / ClaudeBot / 学習・蒸留・評価パイプライン） | **一切禁止**（[MITNC-1.0](https://github.com/the-shop/mitnc) 準拠の除外条項および EU 指令 2019/790 第 4 条(3) TDM オプトアウトを明示；独立した個人利用者のツール選択自体は制限しませんが、Anthropic への権利付与は一切行われません） |

- **商用ライセンスのお問い合わせ**：[Commercial License Issue](https://github.com/gumustudio/XiaHuaAgentForGameDesigner/issues/new?template=commercial-license.md)
