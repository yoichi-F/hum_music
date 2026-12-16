import abcjs from 'abcjs';
import { Midi } from '@tonejs/midi';
import { Capture, decodeFile, MAX_SECONDS, resample, toWav } from './capture';
import { audioEnvelope, DEMO_NOTES, joinNextNote, melodyFromDetections, mergeSustainedDetections, noteName, quantize, toAbc, toAbcDocument, type DetectedNote, type Note } from './music';
import { Playback } from './playback';
import { ENGINE_NAMES, isEngine, sampleRateFor, type Engine } from './engines';
import { changeNotationTempo, isRhythmMode, moveNoteStart, originalRhythm, type RhythmMode } from './timing';
import { Timeline } from './timeline';
import './style.css';

const icons = {
  mic: '<rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  play: '<path d="m8 4 13 8-13 8Z"/>',
  note: '<path d="M9 18V5l12-3v13M9 8l12-3"/><ellipse cx="6" cy="18" rx="3" ry="3"/><ellipse cx="18" cy="15" rx="3" ry="3"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  shield: '<path d="m12 2 9 4v6c0 6-9 10-9 10S3 18 3 12V6Z"/><path d="m8 12 3 3 5-6"/>',
  download: '<path d="M12 3v13m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
};
const icon = (name: keyof typeof icons) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

$('app').innerHTML = `
  <header class="header">
    <a class="wordmark" href="./" aria-label="hum. ホーム">hum<span>.</span><i class="brand-wave"><b></b><b></b><b></b><b></b></i></a>
    <div class="header-right"><span class="local-badge"><span></span>音声は、この端末だけに</span><button class="text-button" id="help-button">使い方 <span>↗</span></button></div>
  </header>
  <main>
    <section class="intro"><div class="eyebrow">YOUR LITTLE MELODY NOTEBOOK</div><h1>ふと浮かんだ鼻歌を、<br class="mobile-break">楽譜に。</h1><p>うたって、見つけて、少しととのえる。<br class="mobile-break">あなたのメロディを残そう。</p></section>
    <div class="workspace">
      <aside class="capture-column">
        <section class="record-card" aria-labelledby="record-heading">
          <div class="card-kicker"><span>01 / CAPTURE</span><span class="record-light" id="record-light">READY</span></div>
          <h2 id="record-heading">ここから、ひとくちのメロディ。</h2>
          <p class="record-description">静かな場所で、伴奏を入れずに歌ってみてください。</p>
          <div class="waveform" id="waveform" aria-hidden="true">${Array.from({ length: 39 }, (_, i) => `<i style="--seed:${7 + Math.round((Math.sin(i * 1.7) + 1) * 9)}px"></i>`).join('')}</div>
          <div class="time"><span id="record-time">00:00</span><span>/ 00:30</span></div>
          <button class="record-button" id="record-button">${icon('mic')}<span>鼻歌を録音する</span></button>
          <div class="record-bottom"><span>最大30秒</span><span>マイクへのアクセスを許可してください</span></div>
          <div class="or"><span></span>または<span></span></div>
          <button class="import-button" id="import-button">${icon('upload')}音声ファイルを読み込む</button>
          <input type="file" id="file-input" accept="audio/*,.m4a,.mp3,.wav,.aac,.ogg,.flac" hidden />
          <p class="file-hint">M4A・MP3・WAVなど / 30秒・20MBまで</p>
        </section>
        <section class="source-card" id="source-card" hidden>
          <div class="small-heading">録音を聴き返す <span id="source-label"></span></div>
          <audio id="source-audio" controls preload="metadata"></audio>
          <button class="primary small" id="analyze-button">${icon('note')}この音声を楽譜にする${icon('arrow')}</button>
        </section>
        <div class="privacy-note">${icon('shield')}<p>録音はアップロードされません。<br>採譜はお使いの端末内で行います。</p></div>
        <button class="demo-button" id="demo-button">まずはサンプルの楽譜を見る <span>↗</span></button>
      </aside>
      <section class="score-column" aria-labelledby="score-heading">
        <div class="score-topline"><div class="eyebrow">02 / YOUR SCORE</div><span class="score-badge" id="score-badge">まだ白紙の音楽ノート</span></div>
        <div class="score-toolbar"><h2 id="score-heading">メロディのスケッチ</h2><button id="play-button" class="play-button" disabled>${icon('play')}<span>再生</span></button></div>
        <div class="settings">
          <label>テンポ <span class="input-unit"><input id="bpm" type="number" value="100" min="40" max="200" step="1" inputmode="numeric" aria-label="テンポ BPM" /><span>BPM</span></span></label>
          <label>拍子<select id="meter"><option value="4">4 / 4</option><option value="3">3 / 4</option></select></label>
          <label>音符の細かさ<select id="grid"><option value="0.5">8分音符</option><option value="0.25">16分音符</option><option value="1">4分音符</option></select></label>
        </div>
        <div class="model-picker"><label for="engine">採譜モデル</label><select id="engine"><option value="basic-pitch">Basic Pitch</option><option value="crepe">CREPE（軽量版・単旋律）</option></select></div>
        <p class="model-hint">同じ録音をモデルを切り替えて試せます。再採譜すると音符の手修正を置き換えます。</p>
        <div class="model-picker"><label for="rhythm-mode">リズム</label><select id="rhythm-mode"><option value="original">元のリズムを維持</option><option value="quantized">拍に合わせて整える</option></select></div>
        <p class="model-hint">選んだ方法は、採譜または「選んだリズムで作り直す」で適用します。</p>
        <div class="progress-card" id="progress-card" hidden>
          <div><span class="spinner"></span><strong id="progress-label">音声を準備しています…</strong><button id="cancel-button" class="text-button">中止</button></div>
          <progress id="progress" max="1" value="0" aria-label="採譜の進行状況"></progress>
          <p>はじめての採譜や長い録音は、時間がかかることがあります。</p>
        </div>
        <div class="score-paper" id="score-paper">
          <div class="empty-score" id="empty-score">
            <div class="paper-corner">♪</div>
            <svg class="empty-staff" viewBox="0 0 450 115" fill="none" aria-hidden="true"><path d="M12 30H438M12 43H438M12 56H438M12 69H438M12 82H438" stroke="#d8d9ce"/><path d="M95 28v39m0-38 25-7v37" stroke="#b7c2ae" stroke-width="3"/><ellipse cx="88" cy="68" rx="8" ry="5" fill="#b7c2ae" transform="rotate(-20 88 68)"/><ellipse cx="113" cy="60" rx="8" ry="5" fill="#b7c2ae" transform="rotate(-20 113 60)"/><path d="M240 23v40" stroke="#c9cebc" stroke-width="3"/><ellipse cx="233" cy="64" rx="8" ry="5" fill="#c9cebc" transform="rotate(-20 233 64)"/><path d="M349 31v39" stroke="#d9ddcf" stroke-width="3"/><ellipse cx="342" cy="71" rx="8" ry="5" fill="#d9ddcf" transform="rotate(-20 342 71)"/></svg>
            <h3>まだ名前のない、メロディへ。</h3><p>録音した鼻歌が、ここに楽譜になります。<br>うまく歌おうとしなくて、大丈夫。</p><span class="empty-caption">A SMALL START IS STILL A START.</span>
          </div>
          <div id="notation" hidden></div>
        </div>
        <p class="status" id="status" role="status" aria-live="polite">録音ボタンを押すか、音声ファイルを選んで始めましょう。</p>
        <p id="timing-info" class="model-hint" hidden></p>
        <section id="timing-panel" class="timing-panel" hidden aria-label="音符の開始タイミングを調整">
          <div class="small-heading">音符の位置を微調整<span>左右にドラッグできます</span></div>
          <div class="timing-scroll"><svg id="timing-svg" height="150" role="group" aria-label="秒単位の音符タイムライン"></svg></div>
          <p id="selected-note" class="editor-hint"></p>
          <div class="timing-controls"><button id="timing-earlier" class="secondary">← 20ms前</button><label>開始（秒）<input id="timing-start" type="number" inputmode="decimal" min="0" step="0.001" aria-label="選択した音符の開始秒" /></label><button id="timing-later" class="secondary">20ms後 →</button></div>
          <p class="editor-hint">五線譜の音符をタップしても選べます。開始だけを動かし、音の終わりは維持します。前の音と重なるときは前の音を短くします。</p>
        </section>
        <div class="score-actions" id="score-actions" hidden>
          <label class="title-label">タイトル<input id="title" maxlength="80" value="わたしのメロディ" /></label>
          <div class="action-row"><button id="requantize-button" class="secondary small">選んだリズムで作り直す</button><span>拍への整形は最初の音を曲の先頭に合わせます</span></div>
          <p class="fine-print">整え直すと、音符の手修正は元の採譜結果で置き換わります。</p>
          <details id="editor"><summary>音符を手直しする <span id="note-count"></span></summary><p class="editor-hint">音の高さや長さを修正できます。削除した音の位置は休符になります。同じ高さの音は「次とつなぐ」で、間の休符も含めて1音にできます。</p><div id="note-list"></div><button id="add-note-button" class="secondary small">＋ 末尾に音符を追加</button></details>
          <div class="export-row"><button id="midi-button" class="secondary">${icon('download')}MIDI</button><button id="abc-button" class="secondary">${icon('download')}楽譜（ABC）</button><button id="print-button" class="secondary">楽譜を印刷 / PDF</button></div>
          <p class="save-note" id="save-note">楽譜はこのブラウザに自動保存されます。録音音声は保存されません。</p>
        </div>
      </section>
    </div>
    <section class="how-it-works"><div><span>01</span><h3>浮かんだら、歌う。</h3><p>短いフレーズを、いつもの声で。</p></div><div><span>02</span><h3>音が、楽譜になる。</h3><p>鼻歌の高さと長さを、音符に変換。</p></div><div><span>03</span><h3>あなたらしく、整える。</h3><p>聴きながら直して、MIDIで持ち出す。</p></div></section>
  </main>
  <footer><span class="footer-brand">hum.</span><span>小さなひらめきに、五線譜を。</span><a href="https://github.com/spotify/basic-pitch-ts" target="_blank" rel="noreferrer">Powered by Spotify Basic Pitch ↗</a></footer>
  <dialog id="help-dialog"><div class="dialog-top"><h2>鼻歌を楽譜にするには</h2><button id="close-help" class="text-button" aria-label="閉じる">✕</button></div><ol><li>「鼻歌を録音する」を押し、マイクを許可します。</li><li>ひとつのメロディを1〜30秒歌い、停止します。</li><li>録音を確認して「この音声を楽譜にする」を押します。</li><li>テンポ・拍子・音符の細かさを選び、「選んだリズムで作り直す」で調整します。</li><li>音符を手直しし、再生や保存を楽しみましょう。</li></ol><p>声の揺れや周囲の音で、音符がずれることがあります。伴奏なしの、はっきりした短い鼻歌がおすすめです。「元のリズムを維持」は検出した時刻で再生します。五線譜とABC・PDFは近似表示です。「拍に合わせて整える」は最初の音を第1小節の先頭にそろえます。弱起・三連符・調号の自動推定には対応していません。</p><p>iPhoneではSafariでHTTPSのURLを開いてください。着信や画面ロックで録音が中断されることがあります。PDFは印刷画面から保存できます。</p><p>音声は端末内で処理します。インターネット接続は、アプリと採譜モデルの読み込みに必要です。Spotifyへのログインは不要です。</p></dialog>
`;

type Phase = 'idle' | 'starting' | 'recording' | 'stopping' | 'loading' | 'analyzing';
let phase: Phase = 'idle';
let capture: Capture | undefined;
let recordingTimer = 0;
let sourceBuffer: AudioBuffer | undefined;
let sourceKind: 'recording' | 'file' = 'recording';
let sourceUrl: string | undefined;
let worker: Worker | undefined;
let job = 0;
let notes: Note[] = [];
let rawNotes: DetectedNote[] = [];
let resultEngine: Engine | undefined;
let appliedRhythm: RhythmMode = 'original';
let lastBpm = 100;
let selectedNoteId = '';
let timingBase: Note[] | undefined;
let origin: 'recording' | 'file' | 'demo' | 'saved' = 'recording';
let playing = false;
const playback = new Playback();
const recordButton = $<HTMLButtonElement>('record-button');
const bpmInput = $<HTMLInputElement>('bpm');
const meterInput = $<HTMLSelectElement>('meter');
const gridInput = $<HTMLSelectElement>('grid');
const titleInput = $<HTMLInputElement>('title');
const playButton = $<HTMLButtonElement>('play-button');
const fileInput = $<HTMLInputElement>('file-input');
const engineInput = $<HTMLSelectElement>('engine');
const rhythmInput = $<HTMLSelectElement>('rhythm-mode');
const timingInput = $<HTMLInputElement>('timing-start');
const timeline = new Timeline($('timing-svg') as unknown as SVGSVGElement, index => {
  stopPlayback(); timingBase = notes.map(note => ({ ...note })); selectNote(index);
}, (index, seconds, commit) => adjustTiming(index, seconds, commit), () => {
  if (timingBase) notes = timingBase;
  timingBase = undefined; renderScore(); status('ドラッグを取り消しました。');
});

function rebuildRhythm() {
  const bpm = validBpm();
  appliedRhythm = isRhythmMode(rhythmInput.value) ? rhythmInput.value : 'original';
  notes = appliedRhythm === 'original' ? originalRhythm(rawNotes, bpm) : quantize(rawNotes, bpm, Number(gridInput.value));
  selectedNoteId = notes[0]?.id ?? '';
}

function selectNote(index: number, scroll = false) {
  if (!notes[index]) return;
  selectedNoteId = notes[index].id;
  renderTiming();
  if (scroll) {
    const area = $('timing-panel').querySelector<HTMLElement>('.timing-scroll')!;
    const rect = $('timing-svg').querySelector<SVGRectElement>(`[data-note-index="${index}"] rect`);
    if (rect) area.scrollLeft = Math.max(0, Number(rect.getAttribute('x')) - area.clientWidth / 2);
  }
}

function renderTiming() {
  if (!notes.some(note => note.id === selectedNoteId)) selectedNoteId = notes[0]?.id ?? '';
  const index = notes.findIndex(note => note.id === selectedNoteId);
  const note = notes[index];
  const bpm = Number(bpmInput.value) || lastBpm;
  $('timing-panel').hidden = !note;
  $('timing-info').hidden = !note;
  $('timing-info').textContent = appliedRhythm === 'original'
    ? '元のリズム：再生・MIDIは検出した時刻（先頭の無音も含む）を保持します。五線譜・ABC・PDFは16分音符単位の近似表示です。BPM変更は譜面上の拍の換算だけに反映します。'
    : '拍に合わせたリズムです。微調整した時刻は再生・MIDIに反映し、五線譜・ABC・PDFは16分音符単位で近似します。';
  if (note) {
    $('selected-note').textContent = `${index + 1}番目 ${noteName(note.midi)} · 開始 ${(note.start * 60 / bpm).toFixed(3)}秒 / 終了 ${((note.start + note.duration) * 60 / bpm).toFixed(3)}秒`;
    if (document.activeElement !== timingInput) timingInput.value = (note.start * 60 / bpm).toFixed(3);
    timeline.render(notes, bpm, selectedNoteId, phase === 'idle');
  }
  $('note-list').querySelectorAll<HTMLElement>('.note-row').forEach((row, i) => row.classList.toggle('selected', notes[i]?.id === selectedNoteId));
}

function adjustTiming(index: number, seconds: number, commit = true) {
  if (phase !== 'idle') return;
  const bpm = validBpm();
  notes = moveNoteStart(timingBase ?? notes, index, seconds * bpm / 60, bpm);
  if (commit) {
    timingBase = undefined;
    stopPlayback(); renderScore();
    const note = notes[index];
    if (note) {
      timingInput.value = (note.start * 60 / bpm).toFixed(3);
      status(`開始位置を${(note.start * 60 / bpm).toFixed(3)}秒にしました。音の順序と最短20msを保つ範囲で調整します。`);
    }
  } else renderTiming();
}

function settings() {
  return { title: titleInput.value, bpm: Number(bpmInput.value), meter: Number(meterInput.value) as 3 | 4 };
}

function validBpm() {
  const bpm = Number(bpmInput.value);
  if (!Number.isInteger(bpm) || bpm < 40 || bpm > 200) {
    throw new Error('テンポは40〜200 BPMの整数で指定してください。');
  }
  return bpm;
}

function status(message: string, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

function buttonContents(button: HTMLButtonElement, symbol: keyof typeof icons, text: string) {
  // Keep the hit-tested DOM stable when an input's blur/change event runs
  // between pointerdown and click. This matters particularly in Safari.
  if (button.dataset.symbol !== symbol) {
    button.querySelector('svg')!.innerHTML = icons[symbol];
    button.dataset.symbol = symbol;
  }
  const label = button.querySelector('span')!;
  if (label.textContent !== text) label.textContent = text;
}

function updateControls() {
  const busy = phase !== 'idle';
  recordButton.disabled = busy && phase !== 'recording';
  buttonContents(recordButton, phase === 'recording' ? 'stop' : 'mic', phase === 'recording' ? '録音を停止する' : phase === 'starting' ? 'マイクを準備しています…' : '鼻歌を録音する');
  recordButton.classList.toggle('recording', phase === 'recording');
  $('record-light').textContent = phase === 'recording' ? '● REC' : 'READY';
  $('record-light').classList.toggle('live', phase === 'recording');
  for (const id of ['import-button', 'demo-button', 'analyze-button', 'requantize-button', 'add-note-button', 'midi-button', 'abc-button', 'print-button']) {
    $<HTMLButtonElement>(id).disabled = busy;
  }
  $('editor').querySelectorAll('button, select').forEach(e => (e as HTMLButtonElement).disabled = busy);
  [bpmInput, meterInput, gridInput, titleInput, engineInput, rhythmInput, timingInput].forEach(e => e.disabled = busy);
  for (const id of ['timing-earlier', 'timing-later']) $<HTMLButtonElement>(id).disabled = busy || !notes.length;
  playButton.disabled = busy || !notes.length;
  buttonContents(playButton, playing ? 'stop' : 'play', playing ? '停止' : '再生');
  $('progress-card').hidden = phase !== 'analyzing';
  $<HTMLAudioElement>('source-audio').hidden = phase === 'recording' || phase === 'starting';
  renderTiming();
}

function stopPlayback() {
  playback.stop();
  playing = false;
  $<HTMLAudioElement>('source-audio').pause();
  updateControls();
}

function persist() {
  try {
    localStorage.setItem('hum-score-v1', JSON.stringify({ notes, rawNotes, ...settings(), grid: Number(gridInput.value), origin, engine: engineInput.value, resultEngine, rhythmMode: rhythmInput.value, appliedRhythm }));
    $('save-note').textContent = '楽譜はこのブラウザに自動保存されます。録音音声は保存されません。';
  } catch {
    $('save-note').textContent = 'ブラウザに保存できませんでした。MIDIまたはABCファイルを保存してください。';
  }
}

function renderEditor() {
  $('note-list').innerHTML = notes.map((n, index) => `
    <div class="note-row" data-index="${index}"><span class="note-position">${Math.floor(n.start / settings().meter) + 1}<small>小節</small></span>
    <div class="pitch-control"><button class="pitch-down" aria-label="${index + 1}番目の音を半音下げる" ${n.midi <= 36 ? 'disabled' : ''}>−</button><strong>${noteName(n.midi)}</strong><button class="pitch-up" aria-label="${index + 1}番目の音を半音上げる" ${n.midi >= 96 ? 'disabled' : ''}>＋</button></div>
    <select aria-label="${index + 1}番目の音の長さ" class="note-duration">${[0.25, 0.5, 1, 1.5, 2, 3, 4].map((v, i) => `<option value="${v}" ${n.duration === v ? 'selected' : ''}>${['16分', '8分', '4分', '付点4分', '2分', '付点2分', '全音符'][i]}</option>`).join('')}${![0.25, 0.5, 1, 1.5, 2, 3, 4].includes(n.duration) ? `<option value="${n.duration}" selected>${Number(n.duration.toFixed(3))}拍</option>` : ''}</select>
    <button class="note-delete" aria-label="${index + 1}番目の音を削除">×</button></div>
    <button class="note-select text-button" data-index="${index}">${index + 1}番目の開始位置を調整</button>
    ${notes[index + 1]?.midi === n.midi ? `<button class="note-join secondary small" data-index="${index}" aria-label="${index + 1}番目の音を次の同じ音とつなぐ">⌒ 次とつなぐ</button>` : ''}`).join('');
  $('note-count').textContent = `${notes.length}音`;
}

function renderScore(save = true) {
  $('empty-score').hidden = notes.length > 0;
  $('notation').hidden = !notes.length;
  $('score-actions').hidden = !notes.length && !rawNotes.length;
  if (notes.length) {
    const document = toAbcDocument(notes, settings());
    abcjs.renderAbc('notation', document.abc, {
      responsive: 'resize', staffwidth: 650, paddingtop: 20, paddingbottom: 25,
      paddingleft: 12, paddingright: 12, add_classes: true,
      selectTypes: ['note'], selectionColor: '#78943c',
      clickListener: element => {
        if (phase !== 'idle' || typeof element.startChar !== 'number') return;
        const span = document.spans.find(span => element.startChar! >= span.start && element.startChar! < span.end);
        if (span) selectNote(notes.findIndex(note => note.id === span.id), true);
      },
    });
    // Give sparse noteheads/stems a solid transparent hit area on touch screens.
    $('notation').querySelectorAll<SVGGElement>('.abcjs-note').forEach(group => {
      const box = group.getBBox();
      const hit = window.document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      hit.setAttribute('x', String(box.x - 5)); hit.setAttribute('y', String(box.y - 4));
      hit.setAttribute('width', String(box.width + 10)); hit.setAttribute('height', String(box.height + 8));
      hit.setAttribute('fill', 'transparent'); hit.setAttribute('pointer-events', 'all');
      group.append(hit);
    });
    $('score-badge').textContent = origin === 'demo' ? 'サンプルの楽譜' : `${resultEngine ? ENGINE_NAMES[resultEngine] : '保存した楽譜'} · ${notes.length}音`;
  } else {
    $('notation').replaceChildren();
    $('score-badge').textContent = 'まだ白紙の音楽ノート';
  }
  renderEditor();
  updateControls();
  if (save) persist();
}

function setSource(buffer: AudioBuffer, label: string, kind: 'file' | 'recording') {
  if (buffer.duration > MAX_SECONDS + 0.1) throw new Error('30秒以内の音声を選んでください。');
  stopPlayback();
  sourceBuffer = buffer;
  sourceKind = kind;
  if (sourceUrl) URL.revokeObjectURL(sourceUrl);
  sourceUrl = URL.createObjectURL(toWav(buffer));
  $<HTMLAudioElement>('source-audio').src = sourceUrl;
  $('source-card').hidden = false;
  $('source-label').textContent = `${label} · ${buffer.duration.toFixed(1)}秒`;
  origin = kind;
  notes = []; rawNotes = [];
  resultEngine = undefined;
  renderScore();
  status('録音を確認したら「この音声を楽譜にする」を押してください。');
}

async function startRecording() {
  stopPlayback();
  phase = 'starting'; updateControls();
  status('マイクの使用を許可してください。');
  capture = new Capture();
  try {
    await capture.start(level => {
      $('waveform').style.setProperty('--level', String(level));
    });
    phase = 'recording'; updateControls();
    $('waveform').classList.add('active');
    const started = performance.now();
    recordingTimer = window.setInterval(() => {
      const seconds = Math.min(MAX_SECONDS, Math.floor((performance.now() - started) / 1000));
      $('record-time').textContent = `00:${String(seconds).padStart(2, '0')}`;
      if (seconds >= MAX_SECONDS) void stopRecording();
    }, 100);
    status('録音中です。歌い終わったら停止ボタンを押してください。');
    if (document.hidden) await stopRecording();
  } catch (error) {
    phase = 'idle'; capture = undefined; updateControls();
    const name = error instanceof DOMException ? error.name : '';
    status(name === 'NotAllowedError' ? 'マイクが許可されていません。Safariのサイト設定でマイクを許可してから、もう一度お試しください。' : name === 'NotFoundError' ? '使用できるマイクが見つかりません。音声ファイルからも採譜できます。' : errorMessage(error), true);
  }
}

async function stopRecording() {
  if (phase !== 'recording' || !capture) return;
  clearInterval(recordingTimer);
  phase = 'stopping'; updateControls();
  $('waveform').classList.remove('active');
  try { setSource(await capture.stop(), '鼻歌の録音', 'recording'); }
  catch (error) { status(errorMessage(error), true); }
  finally { phase = 'idle'; capture = undefined; updateControls(); }
}

const errorMessage = (error: unknown) => error instanceof Error ? error.message : '処理に失敗しました。もう一度お試しください。';

function cancelAnalysis() {
  job++;
  worker?.terminate(); worker = undefined;
  phase = 'idle'; updateControls();
  status('採譜を中止しました。録音を残したまま、もう一度試せます。');
}

async function analyze() {
  if (!sourceBuffer || phase !== 'idle') return;
  try { validBpm(); } catch (error) { status(errorMessage(error), true); return; }
  stopPlayback();
  phase = 'analyzing'; updateControls();
  const thisJob = ++job;
  const engine: Engine = isEngine(engineInput.value) ? engineInput.value : 'basic-pitch';
  const sampleRate = sampleRateFor(engine);
  $<HTMLProgressElement>('progress').value = 0;
  $('progress-label').textContent = `${ENGINE_NAMES[engine]}を準備しています…`;
  status('鼻歌のメロディを探しています。');
  try {
    const samples = await resample(sourceBuffer, sampleRate);
    if (thisJob !== job) return;
    const rms = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
    if (rms < 0.001) throw new Error('音声が小さいか、無音です。マイクに少し近づいて録音してください。');
    const peak = samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    if (peak > 0 && peak < 0.5) for (let i = 0; i < samples.length; i++) samples[i] *= 0.5 / peak;
    const envelope = audioEnvelope(samples, sampleRate);
    worker = new Worker(new URL('./transcribe.worker.ts', import.meta.url), { type: 'module' });
    const thisWorker = worker;
    const duration = sourceBuffer.duration;
    const timeout = window.setTimeout(() => {
      if (thisJob === job && phase === 'analyzing') fail('処理に時間がかかっています。短い録音で、もう一度お試しください。');
    }, 180_000);
    const cleanup = () => { clearTimeout(timeout); thisWorker.terminate(); if (worker === thisWorker) worker = undefined; };
    const fail = (message: string) => { cleanup(); phase = 'idle'; updateControls(); status(message, true); };
    thisWorker.onerror = () => {
      if (thisJob !== job) { cleanup(); return; }
      fail('採譜の処理を開始できませんでした。ページを再読み込みするか、短い音声でお試しください。');
    };
    thisWorker.onmessage = ({ data }) => {
      if (thisJob !== job) { cleanup(); return; }
      if (data.type === 'progress') {
        $<HTMLProgressElement>('progress').value = data.progress;
        $('progress-label').textContent = `${ENGINE_NAMES[engine]}で採譜中… ${Math.round(data.progress * 100)}%`;
      } else if (data.type === 'result') {
        cleanup(); phase = 'idle';
        origin = sourceKind;
        resultEngine = engine;
        rawNotes = mergeSustainedDetections(melodyFromDetections(data.notes, duration), envelope);
        rebuildRhythm();
        renderScore();
        status(notes.length ? '楽譜ができました。再生して、テンポや音符を調整してみましょう。' : '音符を検出できませんでした。静かな場所で、はっきりした鼻歌を録音してみてください。', !notes.length);
      } else if (data.type === 'error') {
        console.error(`${ENGINE_NAMES[engine]}:`, data.message);
        fail('採譜モデルを読み込めないか、解析に失敗しました。通信を確認し、短い音声でお試しください。');
      }
    };
    const modelPath = engine === 'crepe' ? 'model/crepe/model.json' : 'model/model.json';
    thisWorker.postMessage({ samples, engine, modelUrl: new URL(`${import.meta.env.BASE_URL}${modelPath}`, location.href).href }, [samples.buffer]);
  } catch (error) {
    if (thisJob !== job) return;
    phase = 'idle'; updateControls(); status(errorMessage(error), true);
  }
}

recordButton.addEventListener('click', () => void (phase === 'recording' ? stopRecording() : startRecording()));
$('import-button').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file || phase !== 'idle') return;
  phase = 'loading'; stopPlayback(); updateControls();
  status('音声ファイルを読み込んでいます…');
  try { setSource(await decodeFile(file), file.name, 'file'); }
  catch (error) { status(errorMessage(error), true); }
  finally { phase = 'idle'; fileInput.value = ''; updateControls(); }
});
$('analyze-button').addEventListener('click', () => void analyze());
$('cancel-button').addEventListener('click', cancelAnalysis);
$('demo-button').addEventListener('click', () => {
  stopPlayback(); origin = 'demo';
  resultEngine = undefined;
  rawNotes = DEMO_NOTES.map(n => ({ ...n }));
  bpmInput.value = '120'; gridInput.value = '0.5'; titleInput.value = 'ひだまりのメロディ';
  rhythmInput.value = 'quantized'; lastBpm = 120; rebuildRhythm();
  renderScore();
  status('サンプルの楽譜です。再生・音符の修正・MIDI保存を試せます。鼻歌の採譜を試すには録音してください。');
});

playButton.addEventListener('click', async () => {
  if (playing) { stopPlayback(); return; }
  try {
    const bpm = validBpm();
    $<HTMLAudioElement>('source-audio').pause();
    playing = true; updateControls();
    await playback.play(notes, bpm, () => { playing = false; updateControls(); });
  } catch (error) { stopPlayback(); status(errorMessage(error), true); }
});
$<HTMLAudioElement>('source-audio').addEventListener('play', () => {
  playback.stop(); playing = false; updateControls();
});

for (const control of [meterInput, titleInput]) {
  control.addEventListener('change', () => {
    try { validBpm(); stopPlayback(); renderScore(); }
    catch (error) { status(errorMessage(error), true); }
  });
}
bpmInput.addEventListener('change', () => {
  try {
    const bpm = validBpm(); stopPlayback();
    if (appliedRhythm === 'original') notes = changeNotationTempo(notes, lastBpm, bpm);
    lastBpm = bpm; renderScore();
  } catch (error) { bpmInput.value = String(lastBpm); status(errorMessage(error), true); }
});
for (const control of [gridInput, rhythmInput]) control.addEventListener('change', () => status('「選んだリズムで作り直す」を押すと反映します。元のリズムを維持する場合、音符の細かさは再生時刻に影響しません。'));
engineInput.addEventListener('change', () => {
  stopPlayback();
  status(sourceBuffer ? '「この音声を楽譜にする」を押すと、選んだモデルで同じ録音を採譜します。現在の楽譜は再採譜するまで保持されます。' : '録音するか音声ファイルを読み込み、選んだモデルで採譜してください。');
  persist();
});
$('requantize-button').addEventListener('click', () => {
  try {
    stopPlayback(); rebuildRhythm(); renderScore();
    status(appliedRhythm === 'original' ? '検出した元のタイミングに戻しました。先頭の無音も維持します。' : '元の採譜結果から、拍に合わせてリズムを整えました。');
  } catch (error) { status(errorMessage(error), true); }
});

$('note-list').addEventListener('click', event => {
  const button = (event.target as HTMLElement).closest('button');
  if (button?.classList.contains('note-select')) { selectNote(Number(button.dataset.index), true); return; }
  if (button?.classList.contains('note-join') && phase === 'idle') {
    stopPlayback();
    notes = joinNextNote(notes, Number(button.dataset.index));
    renderScore(); status('同じ高さの2つの音を、1つの伸ばし音につなぎました。');
    return;
  }
  const row = button?.closest<HTMLElement>('.note-row');
  if (!button || !row || phase !== 'idle') return;
  const index = Number(row.dataset.index);
  stopPlayback();
  if (button.classList.contains('pitch-up')) notes[index].midi = Math.min(96, notes[index].midi + 1);
  if (button.classList.contains('pitch-down')) notes[index].midi = Math.max(36, notes[index].midi - 1);
  if (button.classList.contains('note-delete')) notes.splice(index, 1);
  renderScore();
  status('音符を修正しました。');
});
for (const [id, amount] of [['timing-earlier', -0.02], ['timing-later', 0.02]] as const) {
  $(id).addEventListener('click', () => {
    const index = notes.findIndex(note => note.id === selectedNoteId);
    if (index >= 0) { timingBase = undefined; adjustTiming(index, notes[index].start * 60 / validBpm() + amount); }
  });
}
timingInput.addEventListener('change', () => {
  const index = notes.findIndex(note => note.id === selectedNoteId);
  const seconds = Number(timingInput.value);
  if (index >= 0 && Number.isFinite(seconds) && timingInput.value !== '') { timingBase = undefined; adjustTiming(index, seconds); }
  else { status('開始位置を秒数で入力してください。', true); timingInput.blur(); renderTiming(); }
});
$('note-list').addEventListener('change', event => {
  const select = event.target as HTMLSelectElement;
  const index = Number(select.closest<HTMLElement>('.note-row')?.dataset.index);
  if (!Number.isInteger(index) || !notes[index] || phase !== 'idle') return;
  stopPlayback();
  const max = notes[index + 1] ? notes[index + 1].start - notes[index].start : 4;
  notes[index].duration = Math.min(Number(select.value), max);
  renderScore(); status(Number(select.value) > max ? '次の音符と重ならない長さに調整しました。' : '音の長さを修正しました。');
});
$('add-note-button').addEventListener('click', () => {
  const last = notes.at(-1);
  const start = last ? last.start + last.duration : 0;
  if (start >= 256 || notes.length >= 256) { status('このスケッチに追加できる音符の上限です。', true); return; }
  stopPlayback();
  notes.push({ id: `manual-${Date.now()}`, midi: last?.midi ?? 60, start, duration: 1, velocity: 0.7 });
  renderScore(); status('末尾に4分音符を追加しました。');
});

function download(bytes: BlobPart, type: string, extension: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = `${titleInput.value.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'melody'}.${extension}`;
  document.body.append(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  status('ファイルを保存しました。iPhoneではダウンロード一覧から確認できます。');
}
$('midi-button').addEventListener('click', () => {
  try {
    const bpm = validBpm();
    const midi = new Midi(); midi.header.setTempo(bpm);
    midi.header.timeSignatures.push({ ticks: 0, timeSignature: [settings().meter, 4], measures: 0 });
    midi.name = titleInput.value;
    const track = midi.addTrack(); track.name = titleInput.value;
    notes.forEach(n => track.addNote({ midi: n.midi, time: n.start * 60 / bpm, duration: n.duration * 60 / bpm, velocity: Math.max(0.1, Math.min(1, n.velocity)) }));
    download(new Uint8Array(midi.toArray()).buffer, 'audio/midi', 'mid');
  } catch (error) { status(errorMessage(error), true); }
});
$('abc-button').addEventListener('click', () => {
  try { validBpm(); download(toAbc(notes, settings()), 'text/vnd.abc;charset=utf-8', 'abc'); }
  catch (error) { status(errorMessage(error), true); }
});
$('print-button').addEventListener('click', () => { stopPlayback(); window.print(); });
$('help-button').addEventListener('click', () => $<HTMLDialogElement>('help-dialog').showModal());
$('close-help').addEventListener('click', () => $<HTMLDialogElement>('help-dialog').close());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { stopPlayback(); if (phase === 'recording') void stopRecording(); }
});

function restore() {
  try {
    const value = JSON.parse(localStorage.getItem('hum-score-v1') ?? 'null');
    if (!value || !Array.isArray(value.notes) || value.notes.length > 256) return;
    if (!Number.isInteger(value.bpm) || value.bpm < 40 || value.bpm > 200 || ![3, 4].includes(value.meter) || ![0.25, 0.5, 1].includes(value.grid)) return;
    let end = 0;
    const validNotes = value.notes.every((n: Note) => {
      const valid = Number.isInteger(n.midi) && n.midi >= 36 && n.midi <= 96 &&
        Number.isFinite(n.start) && n.start >= end - 1e-7 && n.start <= 256 &&
        Number.isFinite(n.duration) && n.duration >= 0.01 && n.duration <= 128 &&
        Number.isFinite(n.velocity) && n.velocity >= 0 && n.velocity <= 1;
      end = n.start + n.duration;
      return valid;
    });
    if (!validNotes || !Array.isArray(value.rawNotes) || value.rawNotes.length > 4096) return;
    notes = value.notes.map((n: Note, i: number) => ({ ...n, id: `restored-${i}` }));
    rawNotes = melodyFromDetections(value.rawNotes, 31);
    bpmInput.value = String(value.bpm); meterInput.value = String(value.meter); gridInput.value = String(value.grid);
    lastBpm = value.bpm;
    rhythmInput.value = isRhythmMode(value.rhythmMode) ? value.rhythmMode : 'quantized';
    appliedRhythm = isRhythmMode(value.appliedRhythm) ? value.appliedRhythm : 'quantized';
    titleInput.value = typeof value.title === 'string' ? value.title.slice(0, 80) : 'わたしのメロディ';
    origin = value.origin === 'demo' ? 'demo' : 'saved';
    engineInput.value = isEngine(value.engine) ? value.engine : 'basic-pitch';
    resultEngine = origin === 'demo' ? undefined : isEngine(value.resultEngine) ? value.resultEngine : 'basic-pitch';
    renderScore(false);
    if (notes.length) status(origin === 'demo' ? '前回のサンプル楽譜を開きました。' : '前回の楽譜を開きました。録音音声は保存されていません。');
  } catch { /* Ignore stale or unavailable browser storage. */ }
}
restore();
updateControls();
