# Violentmonkey Userscripts

個人用 Violentmonkey userscript の正本リポジトリです。

このリポジトリは **public** です。  
スクリプトのソースコードは公開情報として扱い、機密情報を一切コミットしません。

## Scripts

### Language Reactor Don't Learn Translations

Language Reactorの字幕で、Don't Learn に設定された紫色の単語の辞書訳を常時表示します。

- Source: [`scripts/language-reactor-dont-learn-translation.user.js`](./scripts/language-reactor-dont-learn-translation.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/language-reactor-dont-learn-translation.user.js
- **対象**: YouTube / Netflix 上の Language Reactor 字幕。
- **動作**: 動画上の字幕で、色が Don't Learn の紫色（`rgb(184, 148, 197)` 付近）の単語を検出し、その単語の上に日本語の意味（最大3つ）を常時表示します。字幕が切り替わると自動で付け替え、注釈同士だけでなく英語・日本語の字幕本文や動画プレイヤーの字幕も避けて配置します。注釈は動画の拡大縮小に影響されない画面基準の独立レイヤーに描画し、英単語の実際の表示位置に合わせます。字幕や他の注釈と重なる場合は、元の単語近くへの配置を優先し、3語訳→2語訳→1語訳の順に短縮して再試行します。辞書の結果が出る前に一瞬だけ表示される「…」は表示せず、単語ごとに取得結果を保持します。Language Reactorが紫色の単語表示を一時更新しても、350ms以内なら既存の注釈を消さずに維持します。複数行の英語字幕が密集して上部オーバーレイの注釈を置けない場合、該当する単語の字幕行にだけ訳注の高さを確保し、1語の短い訳注を単語の直上に組み込みます。**字幕全体の行間を強制的に拡大する方式は廃止**しました。動画領域や日本語訳に収まらない場合のみ非表示に戻します。診断メニューの `wordStatuses` で `inline-visible` はこの代替表示を意味し、`inlineFallbacks` で該当件数を確認できます。配置できない場合は引き続き注釈を隠して字幕の可読性を優先します。辞書が空応答の場合は永久キャッシュせず15秒後に再取得し、単語キーと画面上の単語表記が違うときは後者でも検索します。2秒間隔の再走査で回復を確認します。表示数・衝突数・辞書取得エラーや単語ごとの状態（取得中・辞書空・配置不可・表示中）はViolentmonkeyメニューの「LR 注釈: 表示診断」から確認できます。
- **仕組み**: Language Reactorの辞書ポップは実際のマウス操作でしか開かないため、ホバーの偽装はせず、LRがホバー辞書に使っている辞書API（`api-cdn-plus.dioco.io`）を単語ごとに直接引いています（同じ単語は1回だけ取得してキャッシュ）。
- **設定**: スクリプト冒頭の `TARGET_LANG`（訳の言語）、`TARGET_COLOR`（紫色）、`MAX_MEANINGS` で調整できます。
- **注意**: 対象は動画上の字幕（`#lln-subs`）で、右側のサイドバー字幕は対象外です。Language Reactor側のAPI・色・DOM構造が変わると調整が必要です。YouTubeでは実ブラウザで表示を確認済み、Netflixは未確認です。

### YouTube Preference Pusher

YouTubeのおすすめを**自分の好みで採点し直す**スクリプトです。YouTube側のアルゴリズムはそのままに、画面に出てきた動画を並べ替え・薄表示・非表示し、好きなチャンネルの新着やキーワード検索から集めた「好み枠」をホーム上部に差し込みます。

- Source: [`scripts/youtube-preference-pusher.user.js`](./scripts/youtube-preference-pusher.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/youtube-preference-pusher.user.js
- **好みの入れ方（併用）**
  - 手動: 好きなチャンネル（`@handle`・URL・`UC…`・名前）、好きなキーワード（`/正規表現/` 可）、NGチャンネル、NGキーワード。末尾 ` | 2` で重み。
  - 自動学習: 高評価した動画、選んだ再生リスト（他人の公開リストも可）、登録チャンネル、任意で「後で見る」と視聴履歴。タイトルの語は、普段フィードに流れてくる動画と比べて「自分の好みに特有な語」だけを重み付けします（「動画」「解説」のような汎用語は自動的に弱くなる）。
  - カード上の 👍 は、押したときにYouTube本体へ高評価を送信し、Preference Pusherの好みデータにも加点します（ホーム・関連動画・検索結果・再生履歴）。再生履歴では👍のみ表示します。👎 / 🚫 はYouTubeにも「興味なし」等を送ります。
- **表示**: スコアが高い動画は緑枠＋上へ、好み要素がない動画は薄く（濃さは設定で変更可、設定で「隠す」も可）、NGは非表示。ホームと関連動画は「読み込まれた塊ごと」に並べ替えるので、見ている途中の上の方は動きません。検索結果はNG非表示とスコア表示だけ。
- **好み枠**: 好きなチャンネル・学習したチャンネルのRSS新着と、好きなキーワード・学習した語での「今月/今週」の検索結果を採点し、点数順の候補プールとして保存します（既定4時間ごとに更新、見た動画と✕で外した動画は出さない）。ホーム上部に1行、さらにスクロールで読み込まれる塊ごとに「好み枠のつづき」を1行挟みます。1行の本数はホームの1行に並ぶ本数に自動で合わせ（横スクロールなし）、入りきらない分は次の行に回します。✕で外した所はプールの次の動画で埋まります。並べ替えが有効なら、その塊の「良い動画」と「薄い動画」の間に入ります。検索はログインなしで送るので、自分の検索履歴には残らず、パーソナライズもされません。
- **「興味なし」の送信（C）**: 👎 は「興味なし」、🚫 は「チャンネルをおすすめに表示しない」を、そのカードのメニューからYouTubeにも送ります。まとめて送るときは「操作」タブの選択モードで、カードをクリックして選んでから送ります（最初は点数がマイナスの動画だけ選択済み。「薄い動画すべて」で一括選択も可）（押したときだけ、1件ずつ間隔をあけて実行）。
- **しないこと**: 自動再生・自動高評価はしません。高評価はユーザーがカードの👍を押した場合だけ送信します。通信は youtube.com 内だけで、外部サーバーには何も送りません。
- **設定**: 画面左下の 🎯 ボタン、またはViolentmonkeyのメニュー。データ（設定・学習結果）はこのブラウザのViolentmonkeyにだけ保存され、「データ」タブでエクスポート／インポートできます。
- **初回**: インストール後しばらくすると自動で一度学習します（以後は既定7日ごと）。高評価が少ない場合は「学習」タブで視聴履歴や再生リストを足してください。
- **注意**: YouTubeのDOMや内部APIが変わると調整が必要です。2026-10時点のホーム（`yt-lockup-view-model` 系の新UI）・メニュー構造・内部APIの応答形式は実ブラウザで確認済み。動画ページの関連動画と検索結果は、視聴・検索履歴を汚さないため実ページでの確認は未実施です。

### Language Reactor Word Stock

Language Reactorの字幕で、覚えたい英単語を **Alt+クリック**（MacはOption+クリック）すると、Googleスプレッドシートにストックします。

- Source: [`scripts/language-reactor-word-stock.user.js`](./scripts/language-reactor-word-stock.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/language-reactor-word-stock.user.js
- 受け口: [`apps-script/word-stock/Code.gs`](./apps-script/word-stock/Code.gs)
- **保存される列**: 単語 / 意味（LRの辞書から最大3つ）/ 例文（その字幕の文）/ 動画タイトル / リンク（YouTubeはその場面の2秒前から再生）/ 追加日時 / 回数 / 最終保存 / メモ（自由記入）。
- **重複**: 同じ単語は新しい行を作らず「回数」と「最終保存」を更新し、別の例文なら最大3つまで追記します。
- **対象**: 動画上の字幕と右サイドバーの字幕の両方。Alt+クリックはLR側には渡さないので、通常クリックの動作（一時停止や辞書）はそのままです。

#### 初回セットアップ

1. 新しいGoogleスプレッドシートを作り、`拡張機能 > Apps Script` を開く。
2. `Code.gs` の中身を [`apps-script/word-stock/Code.gs`](./apps-script/word-stock/Code.gs) で置き換えて保存。
3. `デプロイ > 新しいデプロイ` → 種類「ウェブアプリ」、実行するユーザー「自分」、アクセスできるユーザー「全員」でデプロイし、表示された権限を許可。
4. 表示されたウェブアプリURL（`…/exec`）をコピー。
5. YouTubeでViolentmonkeyのメニュー → `単語ストック: 保存先URLを設定` に貼り付け（未設定のまま初めてAlt+クリックしたときも聞かれます）。

- **注意**: ウェブアプリURLはViolentmonkeyのスクリプト用ストレージにだけ保存し、このリポジトリには入れません。URLを知っている人はシートに行を追加できてしまうので、URLは共有しないでください。`Code.gs` を変更したときは「デプロイを管理」から同じデプロイの新バージョンを作るとURLが変わりません。Netflixでは未確認です。

### SNS Post Stock（X / Threads 投稿ストック）

X と Threads の各投稿アクション行に **📌** ボタンを追加し、ワンタップでNotionの恒久保存DBへ直接保存します。Google Apps Script / Google Sheets は経由しません。

- Source: [`scripts/sns-post-stock.user.js`](./scripts/sns-post-stock.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/sns-post-stock.user.js
- 保存先: [Notion — SNS Post Archive](https://app.notion.com/p/a94abaa6d2c841528c42aa4f3c08c4f5)（Postsページ配下）
- **対象**: `x.com` / `twitter.com` / `www.threads.com`（旧 `threads.net` も可）。タイムライン・検索・プロフィール・投稿詳細のどこでも使えます。
- **操作**: 📌 を押すとNotionへ保存して ✓ に変わります。同じ投稿を再保存した場合は新しい行を作らず、既存レコードの本文・数値を更新し、最大30件のエンゲージメント推移を保持します。
- **タグ**: 📌 にホバー（PC）または長押し（スマホ）でタグパネルが開きます。未保存の投稿はタグを選びながら保存でき、保存済み投稿はタグの付け外しができます。既存タグ候補はNotionの直近最大1,000投稿から使用頻度を集計し、10分間ローカルキャッシュします。
- **Notionの保存項目**: 投稿者名・ハンドル・本文・投稿日時・投稿URL・SNS・いいね・リポスト・返信・引用・ブックマーク・表示・シェア・メディア数・メディアJSON・リンクJSON・保存元URL・初回/最終保存日時・保存回数・タグ・メモ・メトリクス履歴・Full Payload・本文省略フラグ。
- **重複判定**: `Platform:Post ID` をキーにNotionのData Sourceを検索します。再保存では既存メモ・タグを維持し、30件を超えたスナップショットは古いものから整理します。
- **初回セットアップ**:
  1. [SNS Post Archive](https://app.notion.com/p/a94abaa6d2c841528c42aa4f3c08c4f5) を開き、Notion API integration（既存のNotion API tokenに対応するintegration）にデータベースへのアクセス権を付与します。親ページからアクセスが継承されていれば追加操作は不要です。
  2. 上のInstall / updateリンクを開き、Violentmonkeyにインストールします。
  3. XまたはThreadsでViolentmonkeyのメニュー → `投稿ストック: Notion API token を設定` を選び、Notionの `Posts > notion api` に保管しているIntegration Secretを入力します。tokenはViolentmonkeyのローカルスクリプトストレージにのみ保存します。
  4. メニュー → `投稿ストック: Notion 接続テスト` を実行し、`Notion接続OK` を確認します。
- **シークレットの扱い**: tokenはuserscriptのソースコード・README・GitHubには含めません。ブラウザ内のViolentmonkeyストレージに平文で保持するため、そのブラウザプロファイルや拡張機能自体が侵害された場合はtokenも読み取られる可能性があります。不要になったらメニューの `Notion API token を削除` でローカル設定から削除できます。integration側のアクセス範囲は必要なNotionページだけに限定してください。
- **読み出し**: 専用の読み出しAPI tokenは不要です。エージェントからの検索・分析はNotion DB / Notion MCPを直接利用します。
- **本文の注意**: Xのタイムラインで「さらに表示」になっている長文は省略された本文までしか取れません（`Truncated: true`）。投稿詳細を開いて再保存すると全文で更新します。
- **Threadsの注意**: ThreadsのDOMは難読化されているため、本文は `span[dir=auto]` から抽出し、表示テキスト全体も `rawText` に保存します。メディアURL（X・ThreadsのCDN）は期限切れになる場合があります。
- **既存シートのデータ**: 旧Google Sheetsに保存済みの投稿は自動移行しません。既存データはそのまま残し、新しい保存からNotionに記録します。

#### AIへの学習受け渡し（v1.4.3）

- 投稿のアクション行の「学」ボタンから My Portal の専用Inboxへ送信します。📌は従来のNotion恒久アーカイブ用です。
- Violentmonkeyの「投稿ストック: 学習受け渡しURLを設定」に `https://my-portal-agent.netlify.app/api/agent-ideas/learning-inbox` を入力してください。送信先はスクリプト内に固定せず、拡張のローカル設定に保存します。別ホストを使う場合は拡張の接続許可も確認してください。
- My Portalの自己研鑽Contextを開き「学習送信キー」を設定し、Violentmonkeyの「投稿ストック: 学習送信キーを設定」に同じ値を入力してください。キーは送信専用で、ソースには含めません。送信先URLを変更すると、誤送信防止のためキーが消去されます。
- 「投稿ストック: 学習受け渡し接続テスト」はデータを登録せず、認証のみ確認します。
- 投稿の観測原典をサーバー側で重複判定し、原典の永続化・Contextへの参照登録・Inboxの削除を単一トランザクションで処理します。「学」は省略本文を送信しません。「もっと見る」の展開を試み、同じ投稿の本文を確認してから送信します。自動取得に失敗した場合は投稿詳細を開いて再試行してください。Threadsでは投稿詳細での取得を優先します。画像等は参照を保持します。受領は知識の正式採用ではありません。
- X記事（Articles）は通常投稿の `tweetText` と別構造なので、記事詳細の `twitterArticleReadView` / `twitter-article-title` / `twitterArticleRichTextView` からタイトルと表示済み本文を抽出して `text` に段落付きで保存します。記事本文のリンクと媒体参照も保持します。記事プレビューや未読み込みの本文は保存成功にせず、プレビューの場合は記事詳細を開いて再度「学」を押すよう案内します。本文確定前・別投稿への遷移時も送信しません。追加のX APIリクエストは発行しません。
- 記事本文の取得・送信はブラウザの表示と既存Inboxの128KB保存上限に依存します。上限超過時は途中で切らず送信エラーになります。旧版で画像だけ保存済みの記事は自動変更されないため、更新後に詳細から再送してください。
- 旧Notion Learning Inboxの未受領分は移行確認まで残します。


### Affiliate DB Clipper（Amazon / 楽天 → Free Consult）

Amazon.co.jp・楽天市場の商品ページと、楽天アフィリエイトの**リンク作成ページ**の右下にボタンを出し、ワンタップで Free Consult の商品カタログへ登録します。最新 v1.2.1 はAmazonの商品属性・アフィリエイトURL・人気根拠・画像の利用証跡まで同じ編集パネルで管理します。Affiliate Operator MCPは経由しません。

- Source: [`scripts/affiliate-db-clipper.user.js`](./scripts/affiliate-db-clipper.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/affiliate-db-clipper.user.js
- **保存先**: Free Consult Worker REST API `https://consult.antonbase.com/api/affiliate-intelligence`。Amazonは Firestore `amazon_products`、楽天は Firestore `rakuten_products`。管理画面と同じ検証・リビジョン確認を通り、Firestore鍵はブラウザに置きません。
- **Amazonの登録項目**
  - ASIN、商品名、正規URL、既存のパンくずカテゴリ階層。
  - ブランド、型番・モデル番号、仕様メモ、編集カテゴリ、紹介文、共通商品ID。
  - Amazonアソシエイトリンク。Amazon SiteStripeで生成した**フルURL**またはリンクHTMLを貼り付けると、対象ASINと `tag=...-22` を検証して保存します。短縮URL（`amzn.to`）は遷移先ASINをこの場で検証できないため受け付けません。アソシエイトタグのメニュー設定から通常リンクを組み立てる方法も引き続き使えます。 SiteStripeが商品を直接リンク対象外と表示した場合は、自動タグ付けも停止し、保存時に既存の直リンクと広告有効フラグを解除します。
  - 過去1か月の購入表示、星評価、レビュー件数、観測日、根拠URL、説明。ページ上の表示値を手入力し、しきい値表現を実数として扱わない形で保存します。
- **画像の扱い**
  - Amazon由来のSiteStripe / PA API / Creators API画像URLは恒久DBに保存しません。公式規約では画像リンクの保持は最大24時間で、商品コンテンツの収集・集約にも制約があります。
  - 恒久画像として登録できるのは、自主管理ImageKitまたは許諾済みメーカー素材。出典URL・利用条件URL・確認日・Web掲載可否を保存し、未確認画像は公開APIから返しません。
  - Amazonの商品ページから画像URLをスクレイピングしたり、画像をダウンロード・再ホストしたりしません。SNSへの転用許可も自動では付与しません。
  - 楽天の商品ページからは画像を取得しません。楽天アフィリエイトのリンク作成ページから生成されたリンクHTMLに含まれる楽天画像のみ、既存の方法で保存します。
- **公開ゲート**: Amazon広告リンクはサイト登録・開示条件・正しいアソシエイトURLの確認が揃った場合だけ有効化できます。画像は画像利用条件の確認まで公開しません。
- **重複**: 既存の商品は作り直さず編集パネルを開きます。楽天では同じ商品ページの行を一致扱いにします。Amazonと楽天で同じ商品なら、共通商品IDを揃えると1枚のカードにまとまります。
- **編集パネル**: Amazonは商品属性、フルアフィリエイトURL、人気根拠、画像出典・利用状態、編集棚を更新できます。楽天は従来どおり商品名・カテゴリ・紹介文・棚・共通商品ID・状態を編集し、リンク作成画面からリンクと画像を追加できます。

#### 初回セットアップ

1. Violentmonkeyメニュー → `アフィDB: 管理者トークンを設定` に、Free Consult管理画面で使う管理者トークンを入力します。Amazonと楽天で共通です。
2. （任意）`アフィDB: Amazonアソシエイトタグを設定`。
3. `アフィDB: 接続テスト` で確認します。

- **注意**: トークンはこのブラウザのViolentmonkeyにだけ保存し、このリポジトリには入れません。管理者トークンはFree Consult管理APIを読み書きできるため、共有端末では使わないでください。401が返ったトークンは自動で消去され、次回入力を求めます。
- **実機確認の範囲**: 拡張機能のAmazon実ページにおける新UI操作とSiteStripeリンクの貼り付けは未確認です。API側の保存・検証はFree ConsultのWorkerテストで確認します。ボタンが出ないときはコンソールで `__affiliateDbClipperDebug()` を確認してください。

### X Inline Translator（Chrome組み込みAI）

Xのタイムライン上で投稿を日本語へ翻訳し、選択した英単語・フレーズの日本語訳をポップアップ表示します。既存の `X Lightweight` と併用できます。

- Source: [`scripts/x-inline-translator.user.js`](./scripts/x-inline-translator.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/x-inline-translator.user.js
- **対応**: デスクトップ版 Chrome 138以降で、組み込み `Translator` APIが利用できる環境。モデルや言語ペアはChrome側の対応状況によります。スマートフォンには非対応です。
- **操作**: 各投稿下の「日本語訳」をクリックすると、原文を残して訳文を表示します。投稿本文の英単語を**1クリック**すると、その単語の日本語訳をすぐにポップアップ表示します（ポスト詳細への遷移は抑止）。リンク・ハッシュタグ・メンションのクリックやCtrl/Shift等の修飾クリックは元のままです。単語をダブルクリックしても翻訳でき、フレーズをドラッグ選択すると「訳す」ボタンが表示されます。英単語の発音読み上げに加え、ポップアップ内の「Google検索 ↗」を1回押すと、その英単語を新しいタブでGoogle検索できます。検索ボタンを押したときだけ検索語をGoogleへ送信します。
- **通信と費用**: 非公式Google翻訳エンドポイントや外部翻訳APIは呼びません。ブラウザ組み込みモデルで翻訳します。初回はChromeによるモデルダウンロードが必要な場合があります。APIキー・課金・外部サーバーは不要です。
- **辞書との違い**: 選択語の訳語は機械翻訳であり、辞書的な語義・品詞・発音記号の網羅ではありません。読み上げにはブラウザの音声合成を使用します。
- **非対応時**: オンライン翻訳への自動フォールバックは行わず、利用不可の理由を表示します。端末・ブラウザ条件による制約があり、Xでの実機E2E検証は未実施です。

### My Portal X Saved Posts

- Source: [`scripts/x-my-portal-capture.user.js`](./scripts/x-my-portal-capture.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/x-my-portal-capture.user.js
- Xのいいね・ブックマーク一覧に「＋ Portal」を表示します。押した投稿の表示済みデータだけをMy Portalへ保存します。自動スクロール・自動クリック・X API通信・X認証情報の読み取りはありません。元のいいね・ブックマークは変更しません。
- 一覧右上の「一括同期（N件）」で、現在DOMに表示されている投稿をまとめて保存できます。「手動スクロール収集」を開始すると、手動でスクロールして表示した投稿をページ内メモリに最大2,000件一時保持し、一括同期できます。自動スクロールや追加取得はしません。取得不可・保存失敗・未送信を表示し、停止ボタンで未送信分を止められます。My Portalの応答に基づき各投稿に「既存 ✓」（同期前から登録済み）、「新規 ✓」（今回作成）、「同期失敗」を表示し、集計には最初の既存投稿の順番と末尾の連続既存数を表示します。未確認の投稿は「＋ Portal」のままです。表示はこのページの直近の同期結果であり、全履歴の同期完了を保証するものではありません。既存投稿の取得元や指標も従来どおり更新されます。ページ移動・再読み込み・収集終了時は未送信の一時データを破棄します。
- 初回はMy Portalの [/social-archive](https://my-portal-agent.netlify.app/social-archive) にある受信箱で専用送信キーを発行し、Violentmonkeyのメニューで設定してください。省略本文は省略として保存します。キーは公開リポジトリに保存しないでください。
- Xの表示構造が変わるとボタンや取得項目に影響する可能性があります。利用規約に従って使用してください。

### X Lightweight

X の不要 UI や画面効果を減らし、動画をクリックしただけでポスト詳細 URL に遷移する挙動を抑止します。

- Source: [`scripts/x-lightweight.user.js`](./scripts/x-lightweight.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/x-lightweight.user.js

### ChatGPT Lightweight

ChatGPT のアニメーションや装飾を抑え、画面外メッセージ等の描画負荷を軽減します。

- Source: [`scripts/chatgpt-lightweight.user.js`](./scripts/chatgpt-lightweight.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/chatgpt-lightweight.user.js

### YouTube Lightweight

YouTube のアンビエント効果・販促枠・Shorts 等を整理し、ホームや検索結果の画面外描画を軽量化します。

- Source: [`scripts/youtube-lightweight.user.js`](./scripts/youtube-lightweight.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/youtube-lightweight.user.js

### Bilibili Minimal Viewing

Bilibili の広告・大型バナー・コメント等を整理しつつ、動画ページの関連動画は残します。

- Source: [`scripts/bilibili-minimal.user.js`](./scripts/bilibili-minimal.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/bilibili-minimal.user.js

### Bilibili Dual Subtitles (English + Japanese)

Bilibiliの既存字幕を日本語・英語で表示するViolentmonkeyスクリプト（v0.7.0）。Bilibili字幕がない動画では、外部字幕ファイルをローカル読み込みして同じ表示レイヤー・翻訳機能を使えます。

- Source: [`scripts/bilibili-dual-subtitles.user.js`](./scripts/bilibili-dual-subtitles.user.js)
- Install / update: https://raw.githubusercontent.com/nomuonji/violentmonkey/main/scripts/bilibili-dual-subtitles.user.js
- 対象: `www.bilibili.com/video/BV...` の通常動画（分P対応）。ライブ・番組は対象外。
- **外部字幕の読み込み**: 動画プレイヤーの「字幕設定」→「外部字幕を読み込む」からファイルを選択。SRT / VTT / ASS / SSA / Bilibili BCC JSON / 時刻付きTXTに対応します。最大3ファイル、各8MB、各50,000キュー。英語・日本語・中国語をファイル名と本文から自動判定し、判定できない場合は「字幕言語」で手動指定できます。英語・日本語を同時に選ぶとそのまま二重表示します。
- **同期補正**: 「同期補正（秒）」で字幕タイミングを微調整できます。プラスは字幕を遅らせ、マイナスは先行させます（±300秒）。設定値はこのブラウザに保存されます。
- **ローカル処理**: 選択した字幕ファイルの本文はブラウザ内だけで処理し、外部サーバーやBilibiliへアップロードしません。ファイル本文は永続保存しません。ページ・動画を移動した場合は再読み込みが必要です。
- **Kaggle等のデータセット**: ZIPをダウンロード・解凍し、現在再生中のエピソードに対応する字幕ファイルを選んでください。単なる会話テキストなどタイムコードのないファイルは同期表示できず、読み込み時に理由を表示します。アニメ字幕の権利・配布ライセンスは利用前に確認し、字幕データ自体をこの公開リポジトリへコミットしないでください。
- **既存字幕との併用**: Bilibiliの標準字幕を手動取得して使う従来機能、プレイヤー上で後からONにした標準字幕の検出、英語＋日本語／日本語のみ／英語のみの表示、文字サイズ・位置調整は維持します。外部字幕が選択中は標準字幕の自動検出で表示元を上書きしません。「外部字幕を解除」で元の字幕へ戻せます。
- **追加API通信はデフォルト0件**: ページ初期表示・再生位置の定期確認・動画切替時にはBilibiliの追加APIリクエストを送信しません。Chrome翻訳モデルの通信は別扱いです。
- **標準字幕の診断**: 動画右上の「字幕設定 ⚙」内に「標準字幕検出」を表示します。専用クラスによる実字幕・字幕要素ありで実字幕テキスト待ち・検出不可を区別します。canvas、iframe、閉じたShadow DOM内の文字はDOMから取得できません。
- **翻訳モデル**: 対応するデスクトップChromeの [Translator API](https://developer.chrome.com/docs/ai/translator-api) を使用。初回は設定画面の「翻訳モデルを準備」をクリックしてください。
- **キャッシュ・制限**: Bilibiliから取得した字幕は6時間・最大5動画分をローカル保存。外部ファイルは永続キャッシュしません。HTTP 412/429やAPIコード -352/-412時は追加取得を24時間停止します。キャッシュと標準字幕は引き続き利用可能です。
- **注意**: 字幕を読み込むためのBilibili本体の通常通信と、本スクリプトの手動取得通信は別です。通信を減らしてもBilibiliの利用規約への適合が保証されるわけではありません。
- **検証**: SRT / VTT / ASS / BCC JSONのパーサー、タイムコードがないTXTの拒否、ファイル名による言語判定、userscript全体のJavaScript構文を確認。Bilibili実ページの外部ファイル読み込みと同期は、利用者の実ファイル・ブラウザでの最終確認が必要です。

## Installation

Violentmonkey がインストール済みのブラウザで、各スクリプトの **Install / update** の Raw URL を開いてインストールしてください。

以後は userscript 内の `@updateURL` / `@downloadURL` と `@version` を使って GitHub 上の最新版を取得します。

## Migration note

2026-09-24 に Stylus から以下を userscript 化しました。

- Bilibili Minimal Viewing
- ChatGPT Lightweight
- YouTube Lightweight

Stylus バックアップ内にも X Lightweight が含まれていましたが、GitHub 側の `x-lightweight.user.js` の方が新しいため、旧 Stylus 版では上書きしていません。

## 運用方針

- GitHub を userscript の正本とする。
- 端末ごとに同じ GitHub Raw URL からインストールする。
- 修正時は GitHub 上のソースを更新し、必ず `@version` を上げる。
- Violentmonkey 側だけで行ったローカル編集は正本にしない。
- API キー、アクセストークン、Cookie、パスワード、秘密鍵、個人情報などはコードへ直書きしない。
- URL の query parameter や header 値に埋め込まれた token もコミットしない。
- Violentmonkey のバックアップや export データは、保存値や個人情報を含む可能性があるため、そのままこの public repository に置かない。
- 外部サービスの認証が必要になった場合は、公開リポジトリに秘密を置かない設計を先に選ぶ。

詳細は [SECURITY.md](./SECURITY.md) を参照してください。

## Structure

```text
violentmonkey/
├── apps-script/
│   └── word-stock/Code.gs
├── scripts/
│   ├── affiliate-db-clipper.user.js
│   ├── bilibili-dual-subtitles.user.js
│   ├── bilibili-minimal.user.js
│   ├── chatgpt-lightweight.user.js
│   ├── sns-post-stock.user.js
│   ├── x-my-portal-capture.user.js
│   ├── x-inline-translator.user.js
│   ├── x-lightweight.user.js
│   ├── youtube-preference-pusher.user.js
│   └── youtube-lightweight.user.js
├── README.md
└── SECURITY.md
```

- v1.3.0: 保存時に画面上で確認可能な投稿者情報・引用カード・返信/スレッド表示・リンク・ハッシュタグ・メンション・メディア種別とURLも送信します。取得不能項目は推測せず、My Portalは反応指標の最新100回の観測を保持します。外部ファイルのダウンロードやXへの追加通信は行いません。

- v1.4.0: 通常応答の本文・周辺情報を利用する場合は `x-my-portal-response.user.js` もインストールし、Xを通常再読み込みしてください。独立したページコンテキストの補助スクリプトは認証情報・送信キーを扱わず、通常のBookmarks/Likes応答の必要項目のみタブ内に保持します。同期は手動のみ。BookmarksはHARで実証、Likesの応答構造は仮対応で実画面未検証です。捕捉不能時はDOM取得に戻ります。`/i/history` は選択されたタブのラベルで分類します。サイト側による監視検知の有無は保証しません。

- ブラウザ検証： [X同期 ブラウザ検証手順](docs/X_SYNC_BROWSER_VERIFICATION.md)。同期診断には補助スクリプトのバージョン、応答件数、投稿ID/本文長、保存結果が表示されます。

- v1.6.0: 一括同期は最大20件・380KB（UTF-8）ずつMy Portalの専用バッチAPIへ送信。個別同期は従来API。投稿別の既存・新規・検証情報を保持し、停止は送信中のバッチ完了後。通信失敗は結果未確認とし自動再送しません。旧APIなら明示して停止します。Xへの追加通信なし。

- v1.6.1: 実ブラウザ検証で確認された `/i/history/likes` に対応。履歴内で取得元が不明な場合も診断を維持し、タブと経路が矛盾する場合は同期を無効化します。その他の同期・バッチ・補助スクリプトは変更なし。

- 同期 v1.6.2 / 応答補助 v1.1.1: 手動収集、応答キャッシュ（各スクリプト）、投稿別保存診断の上限を各2,000件に拡張。送信は最大20件・380KBずつで従来通り。補助 v1.1.0 との診断互換性を維持するが、応答キャッシュの拡張には補助も更新すること。上限はメモリ内の件数であり、ブラウザのメモリ使用量を保証するものではない。

## X バズ文章研究（v1.7.0）
ホーム `/home` の右上「バズ文章研究」で自動保存を明示的にONにすると、表示済み・画面内の投稿だけから候補を選びMy Portalへ送信。初期OFF、停止可能。いいね・ブックマークとは別の `X バズ文章研究用ストック`。12〜500文字、投稿14日以内、画像・動画・引用・リンク・アンケート・広告・省略本文等は既知のDOM表示で除外。標準100いいね＋10リポストまたは300いいね、厳選500＋30または1000、発掘50＋5または150。表示数が1000以上ならいいね率0.3%未満を除外。表示指標は丸められている場合があり、文章の質を判定するAIではない。1ブラウザの送信試行はUTC日付ごと50件を目安にローカル制御（複数タブの同時操作で厳密な保証なし）、最大10件のバッチ。成功ID直近5,000をローカル保存。通信異常時は停止、追加Xリクエスト・自動スクロール・いいね等の操作なし。通常閲覧のDOM変更、非公開状態の未表示等による限界あり。検知されないことを保証しない。既存キーを使用。

- v1.7.1: バズ文章研究・いいね・ブックマークのパネルを右上へ移動し、共通の228pxコンパクトUI、ON/OFFピル、折りたたみを導入。狭い画面は初期折りたたみ。右下のGrok/チャットを避ける。同期・選別・API・保存条件は変更なし。
