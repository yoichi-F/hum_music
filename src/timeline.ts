import { noteName, type Note } from './music';

export class Timeline {
  private notes: Note[] = [];
  private bpm = 100;
  private selected = '';
  private scale = 100;
  private enabled = true;
  private drag?: { pointer: number; index: number; x: number; start: number; moved: boolean; scale: number };

  constructor(private svg: SVGSVGElement, private select: (index: number) => void,
    private move: (index: number, seconds: number, commit: boolean) => void,
    private cancel: () => void) {
    svg.addEventListener('pointerdown', event => {
      const element = (event.target as Element).closest<SVGGElement>('[data-note-index]');
      if (!element || !this.enabled) return;
      event.preventDefault();
      const index = Number(element.dataset.noteIndex);
      this.select(index);
      this.drag = { pointer: event.pointerId, index, x: event.clientX,
        start: this.notes[index].start * 60 / this.bpm, moved: false, scale: this.scale };
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener('pointermove', event => {
      const drag = this.drag;
      if (!drag || drag.pointer !== event.pointerId) return;
      const delta = event.clientX - drag.x;
      if (!drag.moved && Math.abs(delta) < 3) return;
      drag.moved = true;
      this.move(drag.index, drag.start + delta / drag.scale, false);
    });
    const finish = (event: PointerEvent, cancelled: boolean) => {
      const drag = this.drag;
      if (!drag || drag.pointer !== event.pointerId) return;
      this.drag = undefined;
      if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
      if (cancelled) this.cancel();
      else if (drag.moved) this.move(drag.index, drag.start + (event.clientX - drag.x) / drag.scale, true);
    };
    svg.addEventListener('pointerup', event => finish(event, false));
    svg.addEventListener('pointercancel', event => finish(event, true));
    svg.addEventListener('keydown', event => {
      const element = (event.target as Element).closest<SVGGElement>('[data-note-index]');
      if (!element || !this.enabled) return;
      const index = Number(element.dataset.noteIndex);
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); this.select(index); }
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault(); this.select(index);
      const amount = (event.shiftKey ? 0.1 : 0.02) * (event.key === 'ArrowLeft' ? -1 : 1);
      this.move(index, this.notes[index].start * 60 / this.bpm + amount, true);
    });
  }

  render(notes: Note[], bpm: number, selected: string, enabled: boolean) {
    const focused = (document.activeElement as Element | null)?.closest<SVGGElement>('[data-note-index]');
    const focusIndex = focused && this.svg.contains(focused) ? focused.dataset.noteIndex : undefined;
    this.notes = notes; this.bpm = bpm; this.selected = selected; this.enabled = enabled;
    const length = Math.max(4, ...notes.map(n => (n.start + n.duration) * 60 / bpm + 0.3));
    const width = Math.min(4000, Math.max(620, length * 110 + 32));
    this.scale = (width - 32) / length;
    this.svg.setAttribute('width', String(width));
    this.svg.style.width = `${width}px`;
    this.svg.setAttribute('viewBox', `0 0 ${width} 150`);
    const pitches = notes.map(n => n.midi);
    const low = Math.min(...pitches) - 2;
    const high = Math.max(...pitches) + 2;
    const interval = Math.max(1, Math.ceil(length / 40));
    const grid: string[] = [];
    for (let seconds = 0; seconds <= length; seconds += interval) {
      const x = 16 + seconds * this.scale;
      grid.push(`<path d="M${x} 26V145" stroke="#dce2d1"/><text x="${x + 3}" y="16" fill="#829077" font-size="10">${seconds}s</text>`);
    }
    this.svg.innerHTML = grid.join('') + notes.map((note, index) => {
      const x = 16 + note.start * 60 / bpm * this.scale;
      const y = 40 + (high - note.midi) / (high - low) * 76;
      const w = Math.max(5, note.duration * 60 / bpm * this.scale);
      const active = note.id === this.selected;
      return `<g data-note-index="${index}" class="timing-note${active ? ' selected' : ''}" role="button" tabindex="${enabled ? '0' : '-1'}" aria-label="${index + 1}番目 ${noteName(note.midi)} 開始${(note.start * 60 / bpm).toFixed(3)}秒"><rect x="${x}" y="${y}" width="${w}" height="24" rx="5" fill="${active ? '#dbe8a7' : '#47745b'}" stroke="#31513d"/>${w > 35 ? `<text x="${x + 5}" y="${y + 16}" fill="${active ? '#24412d' : '#fffdf2'}" font-size="10" pointer-events="none">${noteName(note.midi)}</text>` : ''}</g>`;
    }).join('');
    if (focusIndex !== undefined) this.svg.querySelector<SVGGElement>(`[data-note-index="${focusIndex}"]`)?.focus({ preventScroll: true });
  }
}
