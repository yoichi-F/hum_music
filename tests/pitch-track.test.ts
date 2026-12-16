import assert from 'node:assert/strict';
import test from 'node:test';
import { pitchTrackToNotes, type PitchFrame } from '../src/pitch-track.ts';

const frames = (midi: number | null, count: number): PitchFrame[] => Array.from({ length: count }, () => ({ midi, confidence: midi === null ? 0 : 0.9 }));
test('a held pitch remains one long note, with frame-center timing and a bounded end', () => {
  const notes = pitchTrackToNotes(frames(60, 100), 0.02, 2);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].pitchMidi, 60);
  assert.ok(notes[0].durationSeconds > 1.95 && notes[0].durationSeconds <= 2);
});
test('unvoiced gaps preserve repeated notes and short pitch spikes are suppressed', () => {
  const input = [...frames(60, 10), ...frames(61, 1), ...frames(60, 10), ...frames(null, 5), ...frames(60, 20)];
  const notes = pitchTrackToNotes(input, 0.02, 1);
  assert.equal(notes.length, 2);
  assert.ok(notes.every(note => note.pitchMidi === 60));
  assert.ok(notes[1].startTimeSeconds > notes[0].startTimeSeconds + notes[0].durationSeconds);
});
test('silence produces no notes; a stable pitch change stays separate', () => {
  assert.deepEqual(pitchTrackToNotes([], 0.02, 0), []);
  assert.deepEqual(pitchTrackToNotes(frames(null, 100), 0.02, 2), []);
  assert.deepEqual(pitchTrackToNotes([...frames(60, 20), ...frames(64, 20)], 0.02, 0.8).map(note => note.pitchMidi), [60, 64]);
});
