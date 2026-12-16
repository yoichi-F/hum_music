import assert from 'node:assert/strict';
import test from 'node:test';
import { audioEnvelope, joinNextNote, melodyFromDetections, mergeSustainedDetections, quantize, toAbc, type DetectedNote } from '../src/music.ts';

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

function voiceWithBreak(start = -1, end = -1) {
  const samples = Float32Array.from({ length: 44100 }, (_, i) => {
    const time = i / 22050;
    return time >= start && time < end ? 0 : 0.4 * Math.sin(2 * Math.PI * 261.63 * time);
  });
  return audioEnvelope(samples, 22050);
}

test('continuous voice joins fragmented detections into one long note before quantization', () => {
  const pieces = [detection(0.2, 0.4), detection(0.61, 0.35), detection(0.98, 0.62)];
  const merged = mergeSustainedDetections(pieces, voiceWithBreak());
  assert.equal(merged.length, 1);
  assert.ok(Math.abs(merged[0].durationSeconds - 1.4) < 1e-6);
  assert.equal(quantize(merged, 120, 0.5).length, 1);
  assert.equal(pieces[0].durationSeconds, 0.4, 'input stays reusable');
});

test('a real short silence preserves repeated notes even when timestamps touch', () => {
  const pieces = [detection(0.2, 0.4), detection(0.6, 0.5)];
  const merged = mergeSustainedDetections(pieces, voiceWithBreak(0.58, 0.62));
  assert.equal(merged.length, 2);
});

test('long rests, different pitches, and missing audio evidence are never auto-joined', () => {
  assert.equal(mergeSustainedDetections([detection(0.2, 0.4), detection(0.8, 0.5)], voiceWithBreak()).length, 2);
  assert.equal(mergeSustainedDetections([detection(0.2, 0.4), detection(0.6, 0.5, 62)], voiceWithBreak()).length, 2);
  assert.equal(mergeSustainedDetections([detection(0.2, 0.4), detection(0.6, 0.5)], { rms: [], frameSeconds: 0.01 }).length, 2);
});

test('a model detection spanning a real pause is split before sustained-note merging', () => {
  const input = [detection(0.2, 0.4), detection(0.6, 0.4), detection(1, 0.6)];
  const merged = mergeSustainedDetections(input, voiceWithBreak(0.75, 0.9));
  assert.equal(merged.length, 2);
  assert.ok(merged[0].startTimeSeconds + merged[0].durationSeconds <= 0.76);
  assert.ok(merged[1].startTimeSeconds >= 0.89);
  assert.equal(quantize(merged, 120, 0.25).length, 2);
});

test('manual join spans the rest and produces a single note across measures', () => {
  const input = quantize([detection(0, 1), detection(1.5, 1)], 120, 0.5);
  const joined = joinNextNote(input, 0);
  assert.equal(joined.length, 1);
  assert.equal(joined[0].duration, 5);
  assert.equal(input.length, 2);
  assert.match(toAbc(joined, { title: 'long note', bpm: 120, meter: 4 }), /=C16- \| =C4/);
  assert.equal(joinNextNote([{ ...input[0], midi: 61 }, input[1]], 0).length, 2);
});
