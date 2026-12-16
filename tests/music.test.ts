import assert from 'node:assert/strict';
import test from 'node:test';
import { melodyFromDetections, quantize, toAbc, type DetectedNote } from '../src/music.ts';

const detection = (start: number, duration: number, pitch = 60, amplitude = 0.8): DetectedNote => ({
  startTimeSeconds: start, durationSeconds: duration, pitchMidi: pitch, amplitude,
});

test('hummed melody keeps the dominant voice and rejects invalid or very short detections', () => {
  const notes = melodyFromDetections([
    detection(0, 1), detection(0, 1, 72, 0.2), detection(1.2, 0.04),
    detection(1.5, 0.5, 64), detection(2.1, 1, 35), detection(NaN, 1),
  ], 3);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].pitchMidi, 60);
  assert.equal(notes[1].pitchMidi, 64);
});

test('repeated notes remain separate and silence is preserved after trimming initial silence', () => {
  const raw = melodyFromDetections([detection(0.5, 0.45), detection(1, 0.4), detection(2, 0.4, 64)], 3);
  const notes = quantize(raw, 120, 0.5);
  assert.deepEqual(notes.map(n => n.start), [0, 1, 3]);
  assert.deepEqual(notes.map(n => n.duration), [1, 1, 1]);
  assert.equal(notes.length, 3);
  assert.match(toAbc(notes, { title: 'test', bpm: 120, meter: 4 }), /z4/);
});

test('quantization resolves collisions without overlapping notes', () => {
  const notes = quantize([detection(0, 0.8), detection(0.04, 0.7, 64, 0.9), detection(0.65, 0.5, 67)], 120, 0.5);
  assert.equal(notes[0].midi, 64);
  notes.slice(1).forEach((n, i) => assert.ok(notes[i].start + notes[i].duration <= n.start));
  assert.throws(() => quantize([], 0, 0.5));
});

test('notation splits notes at bar lines with ties and pads complete 3/4 bars', () => {
  const notes = [{ id: '1', midi: 60, start: 2, duration: 2, velocity: 0.8 }];
  const abc = toAbc(notes, { title: 'test', bpm: 100, meter: 3 });
  assert.match(abc, /M:3\/4/);
  assert.match(abc, /=C4- \| =C4 z8 \|/);
});

test('notation emits explicit natural accidentals and chooses a bass clef for low voices', () => {
  const raw = [detection(0, 0.5, 49), detection(0.5, 0.5, 48)];
  const abc = toAbc(quantize(raw, 120, 0.5), { title: 'a\nK:G', bpm: 120, meter: 4 });
  assert.match(abc, /K:C clef=bass/);
  assert.match(abc, /\^C,4 =C,4/);
  assert.equal(abc.split('\n').filter(line => line.startsWith('K:')).length, 1);
});
