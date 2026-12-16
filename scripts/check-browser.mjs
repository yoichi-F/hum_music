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
    const detected = await page.evaluate(async ({ wavBase64, workerFile }) => {
      const bytes = Uint8Array.from(atob(wavBase64), char => char.charCodeAt(0));
      const view = new DataView(bytes.buffer);
      const samples = new Float32Array((bytes.length - 44) / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(44 + i * 2, true) / 32768;
      return await new Promise((resolve, reject) => {
        const worker = new Worker(new URL(`assets/${workerFile}`, location.href), { type: 'module' });
        const timeout = setTimeout(() => { worker.terminate(); reject(new Error('Worker inference timeout')); }, 120_000);
        const finish = () => { clearTimeout(timeout); worker.terminate(); };
        worker.onerror = event => { finish(); reject(new Error(event.message)); };
        worker.onmessage = ({ data }) => {
          if (data.type === 'result') { finish(); resolve(data.notes); }
          if (data.type === 'error') { finish(); reject(new Error(data.message)); }
        };
        worker.postMessage({ samples, modelUrl: new URL('model/model.json', location.href).href }, [samples.buffer]);
      });
    }, { wavBase64: makeWav().toString('base64'), workerFile });
    assert.ok(detected.some(note => [60, 64, 67].includes(note.pitchMidi)));
    console.log(`${label}: real Basic Pitch worker inference passed (${detected.length} detections). Web Audio unavailable in this Windows WebKit build; audio UI tests skipped.`);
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
