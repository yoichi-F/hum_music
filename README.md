# hum. — 鼻歌から、楽譜へ。

iPhoneのSafariを中心に使う、小さな鼻歌採譜Webアプリです。Spotifyの[Basic Pitch](https://github.com/spotify/basic-pitch-ts)で音高・開始時刻・長さを検出し、単旋律に整理して五線譜にします。既存の `yoichi-F/musics` とは独立したアプリです。

## 起動

Node.js 22.18以降を使用してください。

```powershell
npm.cmd install
npm.cmd run dev
```

PCのブラウザで表示された `http://localhost:5173` を開きます。

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run preview
```

`dev` / `build` の前に、インストール済みBasic Pitchのモデルを `public/model` にコピーします。モデルも配信サイトに含まれるため、利用時にSpotify APIキーやログインは不要です。

## iPhoneで使う

`dist/` の内容をGitHub Pagesなどの **HTTPS** 対応ホスティングに置き、そのURLをSafariで開きます。相対パスを使っているため、GitHub Pagesのサブディレクトリにも配置できます。PCのLANアドレスをHTTPで開いた場合は、Safariのマイク録音を利用できません。スマホ実機での録音にはHTTPS公開または信頼済み証明書の開発環境が必要です。

### GitHub Pagesへの公開準備

手動実行用の `.github/workflows/pages.yml` を用意しています。このフォルダを新しいリポジトリのルートに置いた後、リポジトリの **Settings → Pages → Source → GitHub Actions** を選びます。**Actions → Publish hum. to GitHub Pages → Run workflow** を実行すると、テスト・ビルド後に公開されます。設定の詳細は[GitHub公式手順](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)を参照してください。

このローカル作業ではGitHubリポジトリの作成や公開は行っていません。

### 操作

1. 「鼻歌を録音する」でマイクを許可し、1〜30秒歌います。
2. 停止して録音を確認し、「この音声を楽譜にする」を押します。
3. テンポ・拍子・音符の細かさを設定します。「リズムを整え直す」で反映します。
4. 必要に応じて音符の高さや長さを修正し、再生します。
5. MIDI、ABC形式の楽譜、印刷画面からPDFを保存できます。

端末の音声ファイル（M4A・MP3・WAVなど、Safariがデコードできる形式）からも採譜できます。最大30秒・20MBです。「サンプル」は用意した音符データを表示するもので、音声解析の実行とは区別しています。

### 伸ばし音が分かれる場合

採譜時には録音の音量の連続性も調べ、同じ高さの音で検出上の隙間が120ms以内・境界付近に大きな音量低下がない場合は、1つの伸ばし音にまとめます。音量の切れ目を確認できた箇所は別の音として残します。検出された1音が途中の無音をまたいでいた場合も、短い無音を取り除いてからまとめます。声の揺れや雑音により完全には区別できません。

分かれた同音が残る場合は「音符を手直しする」を開き、「⌒ 次とつなぐ」を押します。次の同じ高さの音まで、間の休符も含めて1音にします。複数に分かれている場合は繰り返しつなげられます。再生とMIDI出力でも1音になります。小節をまたぐ長音は、楽譜上はタイでつないだ複数の音符として表示されます。

修正を公開サイトに反映するには `src/main.ts`、`src/music.ts`、`src/playback.ts` を同じ場所に上書きし、更新した `tests/music.test.ts` と `scripts/check-browser.mjs`、このREADMEも登録してから、Actionsの「Run workflow」を実行してください。保存済みの楽譜は自動変更しません。新しい自動補正を使うには、音声を読み込み直すか録音して再採譜してください。保存済みの楽譜には手動の「次とつなぐ」を使えます。

## 処理と保存

- AudioWorkletでマイクからPCMを収集し、OfflineAudioContextで22,050 Hz・モノラルに変換します。
- Web Worker内でBasic Pitch / TensorFlow.js CPUバックエンドを実行します。処理の中止・完了時にはWorkerごと解放します。
- 複数音の候補から振幅の強い音を選んで単旋律にし、4分・8分・16分音符単位に整えます。
- 録音の10msごとのRMS音量から、連続した同音の分割をまとめます。音量の切れ目を使った推定なので、明確な切れ目のない同音連打まで完全に判別するものではありません。
- abcjsで五線譜、休符、小節、タイを描画します。低い声の楽譜にはヘ音記号を選びます。
- メロディ再生にはWeb Audioの合成音を使い、MIDIは `@tonejs/midi` で出力します。
- 最新の楽譜と採譜結果をlocalStorageに自動保存します。録音音声はメモリにのみ保持し、再読み込みすると失われます。音声の外部送信はありません。
- ページが非表示になったら録音を停止します。最長30秒で自動停止します。

## 現状の範囲

短い伴奏なしの単旋律が対象です。声の揺れ、倍音、背景音で誤検出することがあるため、手直しを前提にしています。テンポ・拍子はユーザー指定で、最初の音を第1小節の先頭にそろえます。調号の推定、弱起、三連符、複数声部、リアルタイム採譜、完全オフライン動作は未対応です。手直しした結果は「リズムを整え直す」で元の解析結果に置き換わります。

着信・Safariの中断等による音声欠落は実機での確認が必要です。PC上のブラウザ検証はiPhone実機確認を代替しません。

## 検証

`npm test` で、単旋律の抽出、同音の連打と休符、音符の衝突解消、小節をまたぐタイ、低音と臨時記号を確認します。

`npm run build` とプレビューの起動後に `npm run test:browser` を実行すると、Playwrightでスマホ幅の表示、編集、MIDI出力、保存復元、実モデルの推論を確認します。WindowsではMicrosoft Edgeを使用し、WebKitのインストールには `npx playwright install webkit` を使います。別のChromiumチャンネルやWebKit実行ファイルを使う場合は `PLAYWRIGHT_CHROMIUM_CHANNEL` / `PLAYWRIGHT_WEBKIT_EXECUTABLE` を指定します。

今回のWindows上の検証では、Chromiumで実モデルの推論、無音・長さ制限・中止、仮想マイクからのPCM録音が通りました。WebKitでも表示・編集・MIDI・保存復元と実モデルのWorker推論が通りました。ただし、使用したWindows版WebKitにはWeb Audio自体がないため、WebKitでの録音・デコード・音声再生のテストは実行できていません。実際の鼻歌の精度とiPhone実機の録音動作は別途確認が必要です。

## 主なライブラリ

- [Spotify Basic Pitch](https://github.com/spotify/basic-pitch-ts): Apache-2.0
- [TensorFlow.js](https://github.com/tensorflow/tfjs): Apache-2.0
- [abcjs](https://github.com/paulrosen/abcjs): MIT
- [@tonejs/midi](https://github.com/Tonejs/Midi): MIT

Basic Pitchのモデルはnpmパッケージからコピーします。パッケージのライセンスが含まれる場合はモデルとともに配信します。Spotifyによる公式アプリや提携アプリではありません。
