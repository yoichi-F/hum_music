import assert from 'node:assert/strict';
import test from 'node:test';
import { originalRhythm, moveNoteStart, changeNotationTempo } from '../src/timing.ts';
import { toAbcDocument, type DetectedNote } from '../src/music.ts';

const detections: DetectedNote[] = [
  { startTimeSeconds: 0.317, durationSeconds: 0.413, pitchMidi: 60, amplitude: 0.8 },
  { startTimeSeconds: 0.787, durationSeconds: 0.529, pitchMidi: 64, amplitude: 0.8 },
];
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('original rhythm retains initial silence, arbitrary durations and the inter-note gap', () => {
  const notes = originalRhythm(detections, 113);
  notes.forEach((n, i) => { close(n.start * 60 / 113, detections[i].startTimeSeconds); close(n.duration * 60 / 113, detections[i].durationSeconds); });
});
test('original-rhythm tempo changes preserve performance seconds including manual edits', () => {
  const notes = moveNoteStart(originalRhythm(detections, 113), 1, 0.807 * 113 / 60, 113);
  const changed = changeNotationTempo(notes, 113, 87);
  changed.forEach((n, i) => { close(n.start / 87, notes[i].start / 113); close(n.duration / 87, notes[i].duration / 113); });
});
test('moving an onset keeps its end, shortens an overlapping predecessor and preserves later notes', () => {
  const notes = originalRhythm(detections, 120);
  const moved = moveNoteStart(notes, 1, 0.7 * 2, 120);
  close(moved[1].start, 1.4);
  close(moved[1].start + moved[1].duration, notes[1].start + notes[1].duration);
  close(moved[0].start + moved[0].duration, moved[1].start);
  close(notes[0].duration / 2, 0.413);
  const clamped = moveNoteStart(notes, 1, 1000, 120);
  close(clamped[1].duration / 2, 0.02);
  const first = moveNoteStart(notes, 0, -100, 120);
  assert.equal(first[0].start, 0);
});
test('engraving approximates timing without mutating performance and maps tied notes to the source', () => {
  const notes = originalRhythm(detections, 113);
  const snapshot = JSON.stringify(notes);
  const document = toAbcDocument(notes, { title: 'free rhythm', bpm: 113, meter: 4 });
  assert.equal(JSON.stringify(notes), snapshot);
  notes.forEach(note => assert.ok(document.spans.some(span => span.id === note.id)));
  for (const span of document.spans) assert.match(document.abc.slice(span.start, span.end), /^[=^]/);
  const tied = toAbcDocument([{ ...notes[0], start: 3, duration: 3 }], { title: 'tie', bpm: 100, meter: 4 });
  assert.ok(tied.spans.length >= 2);
  assert.ok(tied.spans.every(span => span.id === notes[0].id));
});
