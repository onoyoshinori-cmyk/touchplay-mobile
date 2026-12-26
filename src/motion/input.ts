import type { Task } from './catalog.ts';
import type { TouchSnapshot } from '../core/touch-tracker.ts';
export type Point = { x: number; y: number };
export const pt = (x: number, y: number): Point => ({ x, y });
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
export const angle = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
export const delta = (rad: number) => Math.atan2(Math.sin(rad), Math.cos(rad));
export const center = (ps: Point[]) =>
  pt(ps.reduce((n, p) => n + p.x, 0) / ps.length, ps.reduce((n, p) => n + p.y, 0) / ps.length);
export type Sample = {
  at: number;
  points: Point[];
  kind: 'down' | 'move' | 'up' | 'cancel' | 'hold' | 'frame' | 'sensor';
  remaining?: number;
  ratio?: number;
  axes?: number[];
  fingers?: string;
  value?: number;
};
// Keep the ending point in its original slot for the last position and heading.
export function fromTouch(s: TouchSnapshot, size: number): Sample {
  const points = [...s.points];
  if (s.kind === 'up') points.push(s.changed);
  points.sort((a, b) => a.downAtMs - b.downAtMs || a.id - b.id);
  return {
    at: s.atMs,
    kind: s.kind,
    remaining: s.points.length,
    points: points.map((p) => pt(p.x / size, p.y / size)),
  };
}
function pose(p: Point[], scale: number) {
  return [4, 8, 12, 16, 20]
    .map((i) => {
      const bend = Math.abs(delta(angle(p[i - 1], p[i]) - angle(p[i - 1], p[i - 2])));
      if (i === 4) return dist(p[4], p[5]) < scale * 0.52 || bend < 2.1 ? '0' : bend > 2.5 ? '1' : '?';
      const reach = dist(p[i], p[0]) / Math.max(0.001, dist(p[i - 2], p[0]));
      const joint = Math.abs(delta(angle(p[i - 2], p[i - 1]) - angle(p[i - 2], p[i - 3])));
      return reach < 0.92 || joint < 2.15 ? '0' : reach > 1.09 && joint > 2.5 ? '1' : '?';
    })
    .join('');
}
export class HandInput {
  private previous: Point[] = [];
  read(id: Task, hands: Point[][], at: number): Sample | null {
    const dual = ['C-1', 'H-2', 'H-3', 'H-5'].includes(id);
    if (
      hands.length !== (dual ? 2 : 1) ||
      hands.some((h) => h.length !== 21 || h.some((p) => !Number.isFinite(p.x + p.y)))
    )
      return null;
    // Worker sees an unmirrored square. Both the preview and the game use mirrored coordinates.
    const sorted = hands.map((h) => h.map((p) => pt(1 - p.x, p.y))).sort((a, b) => a[0].x - b[0].x);
    const wrists = sorted.map((h) => h[0]);
    if (dual && wrists[1].x - wrists[0].x < 0.1) return null;
    if (this.previous.length) {
      const jumps = wrists.map((p, i) => dist(p, this.previous[i]));
      if (
        jumps.some((d) => d > 0.32) ||
        (dual && jumps[0] + jumps[1] > dist(wrists[0], this.previous[1]) + dist(wrists[1], this.previous[0]))
      )
        return null;
    }
    this.previous = wrists;
    const h = sorted[0];
    const scale = (p: Point[]) => Math.max(dist(p[5], p[17]), 0.75 * dist(p[0], p[9]));
    if (sorted.some((p) => scale(p) < 0.055)) return null;
    const axes = sorted.map((p) => angle(p[0], p[9]));
    const points = dual
      ? sorted.map((p) => center([p[0], p[5], p[9], p[17]]))
      : id.startsWith('B')
        ? [h[4], h[8], h[12]]
        : id.startsWith('A') || id === 'I-1' || id === 'E-2'
          ? [h[4], h[8]]
          : [h[8]];
    return { at, kind: 'frame', points, axes, ratio: dist(h[4], h[8]) / scale(h), fingers: pose(h, scale(h)) };
  }
}
