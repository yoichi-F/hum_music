import assert from 'node:assert/strict';
import { mkdir, readFile, readdir } from 'node:fs/promises';
import { chromium, webkit, devices } from '@playwright/test';
import midiPackage from '@tonejs/midi';

const { Midi } = midiPackage;
const baseUrl = process.env.TEST_BASE_URL ?? 'http://127.0.0.1:5173';
await mkdir('artifacts', { recursive: true });

function makeWav({ silent = false, seconds = 2.8, sustain = false, repeated = false } = {}) {
  const rate = 22050;
  const length = Math.ceil(rate * seconds);
  const buffer = Buffer.alloc(44 + length * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + length * 2, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(length * 2, 40);
  for (let i = 0; i < length; i++) {
    const time = i / rate - 0.2;
    const note = sustain ? 0 : Math.floor(time / 0.8);
    const local = sustain ? time : time - note * 0.8;
    const noteLength = sustain ? seconds - 0.4 : 0.65;
    if (silent || time < 0 || note < 0 || note > 2 || local > noteLength) continue;
    const frequency = 440 * 2 ** (((sustain || repeated ? 60 : [60, 64, 67][note]) - 69) / 12);
    const envelope = Math.min(1, local / 0.04, (noteLength - local) / 0.06) * (sustain ? 0.7 + 0.25 * Math.sin(2 * Math.PI * 4 * time) : 1);
    const wave = Math.sin(2 * Math.PI * frequency * time) + 0.25 * Math.sin(4 * Math.PI * frequency * time);
    buffer.writeInt16LE(Math.round(wave * envelope * 10000), 44 + i * 2);
  }
  return buffer;
}

async function checkTiming(page, label) {
  const snapshot = () => page.evaluate(() => JSON.parse(localStorage.getItem('hum-score-v1')));
  const close = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) < tolerance, `${label}: ${a} != ${b}`);
  await page.locator('#rhythm-mode').selectOption('original');
  await page.locator('#requantize-button').click();
  const original = await snapshot();
  assert.equal(original.appliedRhythm, 'original');
  original.notes.forEach((note, i) => {
    close(note.start * 60 / original.bpm, original.rawNotes[i].startTimeSeconds);
    close(note.duration * 60 / original.bpm, original.rawNotes[i].durationSeconds);
  });
  await page.locator('#bpm').fill('137');
  await page.locator('#bpm').press('Tab');
  const tempo = await snapshot();
  tempo.notes.forEach((note, i) => close(note.start * 60 / tempo.bpm, original.notes[i].start * 60 / original.bpm));

  await page.locator('#notation .abcjs-note').nth(1).click();
  assert.match(await page.locator('#selected-note').textContent(), /2番目/);
  const start = tempo.notes[1].start * 60 / tempo.bpm;
  const end = (tempo.notes[1].start + tempo.notes[1].duration) * 60 / tempo.bpm;
  await page.locator('#timing-later').click();
  const nudged = await snapshot();
  close(nudged.notes[1].start * 60 / nudged.bpm, start + 0.02);
  close((nudged.notes[1].start + nudged.notes[1].duration) * 60 / nudged.bpm, end);

  const target = page.locator('#timing-svg [data-note-index="1"]');
  await target.scrollIntoViewIfNeeded();
  const bounds = await target.boundingBox();
  assert.ok(bounds);
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2 + 12, bounds.y + bounds.height / 2, { steps: 4 });
  await page.mouse.up();
  const dragged = await snapshot();
  assert.ok(dragged.notes[1].start > nudged.notes[1].start);
  close((dragged.notes[1].start + dragged.notes[1].duration) * 60 / dragged.bpm, end);

  await page.locator('#timing-start').fill('0.823');
  await page.locator('#timing-start').press('Tab');
  const typed = await snapshot();
  close(typed.notes[1].start * 60 / typed.bpm, 0.823);
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#midi-button').click();
  const midi = new Midi(await readFile(await (await downloadPromise).path()));
  close(midi.tracks[0].notes[1].time, 0.823, 0.002);
  close(midi.tracks[0].notes[0].time, original.rawNotes[0].startTimeSeconds, 0.002);
  close(midi.tracks[0].notes[1].time + midi.tracks[0].notes[1].duration, end, 0.002);
  await page.reload();
  await page.locator('#notation svg').first().waitFor();
  const restored = await snapshot();
  close(restored.notes[1].start * 60 / restored.bpm, 0.823);
  assert.equal(await page.locator('#rhythm-mode').inputValue(), 'original');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: `artifacts/${label}-timing.png`, fullPage: true });
  console.log(`${label}: original rhythm, notation-tempo change, staff selection, drag, 20ms nudge, exact input, MIDI and restore passed`);
}

async function checkBrowser(browser, label, { recording = false } = {}) {
  const errors = [];
  const context = await browser.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  // Tests never need to access third-party font servers.
  await page.route('**/fonts.googleapis.com/**', route => route.abort());
  await page.goto(baseUrl);
  await page.getByRole('heading', { level: 1 }).waitFor();
  const supportsAudio = await page.evaluate(() => typeof AudioContext !== 'undefined');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${label}: no horizontal overflow`);
  await page.screenshot({ path: `artifacts/${label}-mobile.png`, fullPage: true });

  await page.getByRole('button', { name: '使い方' }).click();
  assert.equal(await page.locator('dialog').isVisible(), true);
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await page.locator('#demo-button').click();
  assert.equal(await page.locator('.note-row').count(), 9);
  assert.ok(await page.locator('#notation svg').count());
  await page.locator('#editor summary').click();
  await page.locator('.pitch-up').first().click();
  assert.match(await page.locator('.pitch-control strong').first().textContent(), /ド♯/);
  await page.locator('#title').fill('テストのメロディ');
  await page.locator('#bpm').fill('90');
  await page.locator('#meter').selectOption('3');
  if (supportsAudio) {
    await page.locator('#play-button').click();
    assert.match(await page.locator('#play-button').textContent(), /停止/, `${label}: playback status: ${await page.locator('#status').textContent()}`);
    await page.locator('#play-button').click();
  }
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#midi-button').click();
  const download = await downloadPromise;
  const midi = new Midi(await readFile(await download.path()));
  assert.equal(midi.tracks[0].notes.length, 9);
  assert.equal(midi.tracks[0].notes[0].midi, 61);
  assert.equal(Math.round(midi.header.tempos[0].bpm), 90);
  assert.deepEqual(midi.header.timeSignatures[0].timeSignature, [3, 4]);
  await page.reload();
  await page.locator('#notation svg').first().waitFor();
  assert.equal(await page.locator('#title').inputValue(), 'テストのメロディ');
  assert.match(await page.locator('.pitch-control strong').first().textContent(), /ド♯/);
  await page.screenshot({ path: `artifacts/${label}-score.png`, fullPage: true });
  console.log(`${label}: mobile layout, score rendering/editing, MIDI and restore passed${supportsAudio ? ' (with playback)' : ''}`);

  await page.locator('#editor summary').click();
  await page.locator('.pitch-down').nth(1).click();
  await page.locator('.note-join').first().click();
  assert.equal(await page.locator('.note-row').count(), 8);
  const joinedDownload = page.waitForEvent('download');
  await page.locator('#midi-button').click();
  const joinedMidi = new Midi(await readFile(await (await joinedDownload).path()));
  assert.equal(joinedMidi.tracks[0].notes.length, 8);
  assert.ok(Math.abs(joinedMidi.tracks[0].notes[0].duration - 2 * 60 / 90) < 0.01);
  await page.reload();
  await page.locator('#notation svg').first().waitFor();
  assert.equal(await page.locator('.note-row').count(), 8);
  console.log(`${label}: manual sustain join, single MIDI note and persistence passed`);
  await checkTiming(page, label);

  if (supportsAudio) {
  await page.locator('#file-input').setInputFiles({ name: 'melody.wav', mimeType: 'audio/wav', buffer: makeWav() });
  await page.locator('#source-card').waitFor();
  await page.waitForFunction(() => !document.querySelector('#analyze-button').disabled);
  await page.locator('#bpm').fill('100');
  await page.locator('#analyze-button').click();
  await page.waitForFunction(() => document.querySelector('#progress-card').hidden, undefined, { timeout: 120_000 });
  const resultStatus = await page.locator('#status').textContent();
  assert.match(resultStatus, /楽譜ができました/, `${label}: actual model inference: ${resultStatus}`);
  const result = await page.evaluate(() => JSON.parse(localStorage.getItem('hum-score-v1')));
  assert.ok(result.notes.length >= 2, `${label}: model found multiple notes`);
  assert.ok(result.rawNotes.some(note => [60, 64, 67].includes(note.pitchMidi)), `${label}: model found an expected pitch`);
  console.log(`${label}: real Basic Pitch inference passed (${result.notes.length} notes: ${result.notes.map(n => n.midi).join(', ')})`);

  for (const [name, options, expected] of [
    ['sustained', { sustain: true, seconds: 3.4 }, 1],
    ['repeated', { repeated: true }, 3],
  ]) {
    await page.locator('#file-input').setInputFiles({ name: `${name}.wav`, mimeType: 'audio/wav', buffer: makeWav(options) });
    await page.waitForFunction(() => !document.querySelector('#analyze-button').disabled);
    await page.locator('#analyze-button').click();
    await page.waitForFunction(() => document.querySelector('#progress-card').hidden, undefined, { timeout: 120_000 });
    assert.match(await page.locator('#status').textContent(), /楽譜ができました/);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('hum-score-v1')));
    assert.equal(saved.notes.length, expected, `${label}: ${name}: ${JSON.stringify(saved.rawNotes)}`);
    assert.ok(saved.notes.every(n => n.midi === 60));
    console.log(`${label}: real model ${name} transcription passed (${saved.notes.length} notes)`);
  }

  await page.locator('#engine').selectOption('crepe');
  assert.match(await page.locator('#score-badge').textContent(), /Basic Pitch/, 'pending selection does not relabel the existing score');
  const crepeStarted = Date.now();
  await page.locator('#analyze-button').click();
  await page.waitForFunction(() => document.querySelector('#progress-card').hidden, undefined, { timeout: 120_000 });
  assert.match(await page.locator('#status').textContent(), /楽譜ができました/);
  const crepeResult = await page.evaluate(() => JSON.parse(localStorage.getItem('hum-score-v1')));
  assert.equal(crepeResult.resultEngine, 'crepe');
  assert.equal(crepeResult.notes.length, 3, `CREPE same-audio comparison: ${JSON.stringify(crepeResult.rawNotes)}`);
  assert.ok(crepeResult.notes.every(note => note.midi === 60));
  assert.match(await page.locator('#score-badge').textContent(), /CREPE/);
  console.log(`${label}: real CREPE inference on the same recording passed (${Date.now() - crepeStarted} ms)`);

  await page.locator('#file-input').setInputFiles({ name: 'crepe-sustained.wav', mimeType: 'audio/wav', buffer: makeWav({ sustain: true, seconds: 3.4 }) });
  await page.waitForFunction(() => !document.querySelector('#analyze-button').disabled);
  await page.locator('#analyze-button').click();
  await page.waitForFunction(() => document.querySelector('#progress-card').hidden, undefined, { timeout: 120_000 });
  assert.match(await page.locator('#status').textContent(), /楽譜ができました/);
  const heldCrepe = await page.evaluate(() => JSON.parse(localStorage.getItem('hum-score-v1')));
  assert.equal(heldCrepe.notes.length, 1, `CREPE long note: ${JSON.stringify(heldCrepe.rawNotes)}`);
  assert.equal(heldCrepe.notes[0].midi, 60);
  await page.reload();
  await page.locator('#notation svg').first().waitFor();
  assert.equal(await page.locator('#engine').inputValue(), 'crepe');
  assert.match(await page.locator('#score-badge').textContent(), /CREPE/);
  console.log(`${label}: CREPE held note and model-selection restore passed`);

  await page.locator('#file-input').setInputFiles({ name: 'silence.wav', mimeType: 'audio/wav', buffer: makeWav({ silent: true }) });
  await page.waitForFunction(() => !document.querySelector('#analyze-button').disabled);
  await page.locator('#analyze-button').click();
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('無音'));
  assert.equal(await page.locator('#record-button').isEnabled(), true);

  await page.locator('#file-input').setInputFiles({ name: 'long.wav', mimeType: 'audio/wav', buffer: makeWav({ seconds: 31 }) });
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('30秒以内'));

  await page.locator('#file-input').setInputFiles({ name: 'melody.wav', mimeType: 'audio/wav', buffer: makeWav() });
  await page.waitForFunction(() => !document.querySelector('#analyze-button').disabled);
  await page.locator('#analyze-button').click();
  await page.locator('#cancel-button').click();
  assert.match(await page.locator('#status').textContent(), /中止/);
  assert.equal(await page.locator('#analyze-button').isEnabled(), true);
  console.log(`${label}: silence, duration limit and cancellation passed`);

  if (recording) {
    await context.grantPermissions(['microphone']);
    await page.locator('#record-button').click();
    await page.waitForFunction(() => document.querySelector('#record-button').textContent.includes('録音を停止する'));
    await page.waitForTimeout(1300);
    await page.locator('#record-button').click();
    await page.waitForFunction(() => document.querySelector('#status').textContent.includes('録音を確認'));
    assert.match(await page.locator('#source-label').textContent(), /鼻歌の録音/);
    const duration = await page.locator('#source-audio').evaluate(audio => audio.duration);
    assert.ok(duration > 0.5 && duration < 5, `recorded PCM duration ${duration}`);
    console.log(`${label}: microphone → AudioWorklet → WAV recording passed (synthetic device)`);
  }
  } else {
    // Windows Playwright WebKit is built without Web Audio. Test the real
    // inference worker directly; decoding/recording still requires iPhone testing.
    const workerFile = (await readdir('dist/assets')).find(name => name.startsWith('transcribe.worker-') && name.endsWith('.js'));
    for (const engine of ['basic-pitch', 'crepe']) {
    const detected = await page.evaluate(async ({ wavBase64, workerFile, engine }) => {
      const bytes = Uint8Array.from(atob(wavBase64), char => char.charCodeAt(0));
      const view = new DataView(bytes.buffer);
      const originalLength = (bytes.length - 44) / 2;
      const originalRate = view.getUint32(24, true);
      const rate = engine === 'crepe' ? 16000 : 22050;
      const samples = new Float32Array(Math.floor(originalLength * rate / originalRate));
      for (let i = 0; i < samples.length; i++) {
        const position = i * originalRate / rate;
        const left = Math.floor(position);
        const fraction = position - left;
        const a = view.getInt16(44 + left * 2, true) / 32768;
        const b = left + 1 < originalLength ? view.getInt16(44 + (left + 1) * 2, true) / 32768 : a;
        samples[i] = a * (1 - fraction) + b * fraction;
      }
      return await new Promise((resolve, reject) => {
        const worker = new Worker(new URL(`assets/${workerFile}`, location.href), { type: 'module' });
        const timeout = setTimeout(() => { worker.terminate(); reject(new Error('Worker inference timeout')); }, 120_000);
        const finish = () => { clearTimeout(timeout); worker.terminate(); };
        worker.onerror = event => { finish(); reject(new Error(event.message)); };
        worker.onmessage = ({ data }) => {
          if (data.type === 'result') { finish(); resolve(data.notes); }
          if (data.type === 'error') { finish(); reject(new Error(data.message)); }
        };
        const modelPath = engine === 'crepe' ? 'model/crepe/model.json' : 'model/model.json';
        worker.postMessage({ samples, engine, modelUrl: new URL(modelPath, location.href).href }, [samples.buffer]);
      });
    }, { wavBase64: makeWav().toString('base64'), workerFile, engine });
    assert.ok(detected.some(note => [60, 64, 67].includes(note.pitchMidi)));
    console.log(`${label}: real ${engine} worker inference passed (${detected.length} detections). Web Audio unavailable in this Windows WebKit build; audio UI tests skipped.`);
    }
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: `artifacts/${label}-desktop.png`, fullPage: true });
  assert.deepEqual(errors, [], `${label}: no browser errors`);
  await context.close();
}

const edge = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHROMIUM_CHANNEL ?? 'msedge', headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
try { await checkBrowser(edge, 'chromium', { recording: true }); }
finally { await edge.close(); }

const safari = await webkit.launch({ headless: true, ...(process.env.PLAYWRIGHT_WEBKIT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_WEBKIT_EXECUTABLE } : {}) });
try { await checkBrowser(safari, 'webkit'); }
finally { await safari.close(); }
console.log('Browser checks passed. iPhone hardware recording still needs a device check.');
