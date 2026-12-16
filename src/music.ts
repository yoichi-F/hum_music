export interface DetectedNote {
  startTimeSeconds: number;
  durationSeconds: number;
  pitchMidi: number;
  amplitude: number;
}

export interface Note {
  id: string;
  midi: number;
  start: number; // quarter-note beats, relative to the first detected note
  duration: number;
  velocity: number;
}

export interface ScoreSettings {
  title: string;
  bpm: number;
  meter: 3 | 4;
}

export const noteName = (midi: number) =>
  `${['ド', 'ド♯', 'レ', 'レ♯', 'ミ', 'ファ', 'ファ♯', 'ソ', 'ソ♯', 'ラ', 'ラ♯', 'シ'][midi % 12]}${Math.floor(midi / 12) - 1}`;

export function melodyFromDetections(input: DetectedNote[], duration: number): DetectedNote[] {
  const candidates = input.filter(n =>
    Number.isFinite(n.startTimeSeconds) && Number.isFinite(n.durationSeconds) &&
    Number.isFinite(n.amplitude) && Number.isInteger(n.pitchMidi) &&
    n.pitchMidi >= 36 && n.pitchMidi <= 96 && n.durationSeconds >= 0.09 &&
    n.amplitude >= 0.12 && n.startTimeSeconds < duration &&
    n.startTimeSeconds + n.durationSeconds > 0,
  ).map(n => ({ ...n, startTimeSeconds: Math.max(0, n.startTimeSeconds),
    durationSeconds: Math.min(duration, n.startTimeSeconds + n.durationSeconds) - Math.max(0, n.startTimeSeconds) }));
  // Basic Pitch is polyphonic. Keep one dominant voice for a hummed melody.
  const boundaries = [...new Set(candidates.flatMap(n => [n.startTimeSeconds, n.startTimeSeconds + n.durationSeconds]))].sort((a, b) => a - b);
  const segments: (DetectedNote & { source: number })[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    const middle = (start + end) / 2;
    let winner = -1;
    candidates.forEach((n, index) => {
      if (n.startTimeSeconds <= middle && n.startTimeSeconds + n.durationSeconds > middle &&
        (winner < 0 || n.amplitude > candidates[winner].amplitude)) winner = index;
    });
    if (winner < 0) continue;
    const previous = segments.at(-1);
    if (previous?.source === winner && Math.abs(previous.startTimeSeconds + previous.durationSeconds - start) < 1e-6) {
      previous.durationSeconds += end - start;
    } else segments.push({ ...candidates[winner], startTimeSeconds: start, durationSeconds: end - start, source: winner });
  }
  return segments.filter(n => n.durationSeconds >= 0.09).map(({ source: _, ...n }) => n);
}

export function quantize(input: DetectedNote[], bpm: number, grid: number): Note[] {
  if (!Number.isFinite(bpm) || bpm < 40 || bpm > 200 || ![0.25, 0.5, 1].includes(grid)) throw new Error('テンポ・音符の細かさを確認してください。');
  const ordered = [...input].sort((a, b) => a.startTimeSeconds - b.startTimeSeconds);
  if (!ordered.length) return [];
  const origin = ordered[0].startTimeSeconds;
  const snap = (value: number) => Math.round(value / grid) * grid;
  const notes: Note[] = [];
  for (const n of ordered) {
    const start = Math.max(0, snap((n.startTimeSeconds - origin) * bpm / 60));
    const end = Math.max(start + grid, snap((n.startTimeSeconds + n.durationSeconds - origin) * bpm / 60));
    const previous = notes.at(-1);
    if (previous && previous.start === start) {
      if (previous.velocity >= n.amplitude) continue;
      notes.pop();
    }
    const last = notes.at(-1);
    if (last && last.start + last.duration > start) last.duration = start - last.start;
    notes.push({ id: `n${notes.length}-${start}`, midi: n.pitchMidi, start, duration: end - start, velocity: n.amplitude });
  }
  return notes;
}

function abcPitch(midi: number): string {
  const names = ['C', '^C', 'D', '^D', 'E', 'F', '^F', 'G', '^G', 'A', '^A', 'B'];
  const name = names[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  const accidental = name.startsWith('^') ? '^' : '=';
  const letter = name.at(-1)!;
  if (octave >= 5) return accidental + letter.toLowerCase() + "'".repeat(octave - 5);
  return accidental + letter + ','.repeat(Math.max(0, 4 - octave));
}

export function toAbc(notes: Note[], settings: ScoreSettings): string {
  const title = settings.title.replace(/[\r\n\[\]\\]/g, ' ').trim() || 'わたしのメロディ';
  const pitches = notes.map(n => n.midi).sort((a, b) => a - b);
  const clef = (pitches[Math.floor(pitches.length / 2)] ?? 64) < 60 ? 'bass' : 'treble';
  const barSize = settings.meter * 4;
  const tokens: string[] = [];
  let cursor = 0;
  let bar = 0;
  function emit(pitch: string, length: number) {
    let remaining = Math.max(1, Math.round(length));
    while (remaining > 0) {
      const space = barSize - (cursor % barSize);
      const available = Math.min(remaining, space);
      const part = [16, 12, 8, 6, 4, 3, 2, 1].find(v => v <= available)!;
      const tie = pitch !== 'z' && remaining > part ? '-' : '';
      tokens.push(`${pitch}${part === 1 ? '' : part}${tie}`);
      cursor += part;
      remaining -= part;
      if (cursor % barSize === 0) {
        tokens.push('|');
        bar++;
        if (bar % 2 === 0) tokens.push('\n');
      }
    }
  }
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    const at = Math.round(n.start * 4);
    if (at > cursor) emit('z', at - cursor);
    emit(abcPitch(n.midi), n.duration * 4);
  }
  if (!notes.length) emit('z', barSize);
  else if (cursor % barSize) emit('z', barSize - cursor % barSize);
  return `X:1\nT:${title}\nM:${settings.meter}/4\nL:1/16\nQ:1/4=${settings.bpm}\nK:C clef=${clef}\n${tokens.join(' ')}]`;
}

export const DEMO_NOTES: DetectedNote[] = [60, 62, 64, 67, 69, 67, 64, 62, 60].map((pitchMidi, i) => ({
  pitchMidi, startTimeSeconds: 0.3 + i * 0.5, durationSeconds: i === 8 ? 1 : 0.44, amplitude: 0.7,
}));
