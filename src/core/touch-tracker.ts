export interface TouchPoint {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  downAtMs: number;
  pointerType: string;
}

export type TouchEventKind = 'down' | 'move' | 'up' | 'cancel';

export interface TouchSnapshot {
  kind: TouchEventKind;
  changedId: number;
  changed: TouchPoint;
  points: readonly TouchPoint[];
  atMs: number;
}

export interface SafeMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export const DEFAULT_SAFE_MARGINS: SafeMargins = {
  top: 16,
  bottom: 28,
  left: 20,
  right: 20,
};

export function clampToSafeArea(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
  margins: SafeMargins = DEFAULT_SAFE_MARGINS,
): { x: number; y: number } {
  const minX = Math.min(width / 2, margins.left + radius);
  const maxX = Math.max(width / 2, width - margins.right - radius);
  const minY = Math.min(height / 2, margins.top + radius);
  const maxY = Math.max(height / 2, height - margins.bottom - radius);
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

export class TouchTracker {
  private points = new Map<number, TouchPoint>();
  private cleanupListeners: () => void;

  constructor(
    private readonly target: HTMLElement,
    private readonly onChange: (snapshot: TouchSnapshot) => void,
    private readonly edgeGuardPx = 10,
  ) {
    const toLocal = (ev: PointerEvent) => {
      const rect = this.target.getBoundingClientRect();
      return {
        x: ev.clientX - rect.left,
        y: ev.clientY - rect.top,
        width: rect.width,
        height: rect.height,
      };
    };

    const onDown = (ev: PointerEvent) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      ev.preventDefault();
      const { x, y, width, height } = toLocal(ev);
      if (
        ev.pointerType === 'touch' &&
        (x < this.edgeGuardPx || x > width - this.edgeGuardPx || y > height - this.edgeGuardPx)
      ) {
        return;
      }
      try {
        this.target.setPointerCapture(ev.pointerId);
      } catch {
        // Synthetic events or unsupported targets may throw here.
      }
      const now = performance.now();
      this.points.set(ev.pointerId, {
        id: ev.pointerId,
        x,
        y,
        startX: x,
        startY: y,
        downAtMs: now,
        pointerType: ev.pointerType,
      });
      this.emit('down', ev.pointerId, now);
    };

    const onMove = (ev: PointerEvent) => {
      const existing = this.points.get(ev.pointerId);
      if (!existing) return;
      ev.preventDefault();
      const { x, y } = toLocal(ev);
      existing.x = x;
      existing.y = y;
      this.emit('move', ev.pointerId, performance.now());
    };

    const handleEnd = (kind: 'up' | 'cancel') => (ev: PointerEvent) => {
      if (!this.points.has(ev.pointerId)) return;
      ev.preventDefault();
      const { x, y } = toLocal(ev);
      const existing = this.points.get(ev.pointerId)!;
      existing.x = x;
      existing.y = y;
      this.points.delete(ev.pointerId);
      try {
        if (this.target.hasPointerCapture(ev.pointerId)) {
          this.target.releasePointerCapture(ev.pointerId);
        }
      } catch {
        // Ignore release errors.
      }
      this.emit(kind, ev.pointerId, performance.now(), existing);
    };

    const onUp = handleEnd('up');
    const onCancel = handleEnd('cancel');
    const preventContext = (ev: Event) => ev.preventDefault();

    this.target.addEventListener('pointerdown', onDown, { passive: false });
    this.target.addEventListener('pointermove', onMove, { passive: false });
    this.target.addEventListener('pointerup', onUp, { passive: false });
    this.target.addEventListener('pointercancel', onCancel, { passive: false });
    this.target.addEventListener('lostpointercapture', onCancel);
    this.target.addEventListener('contextmenu', preventContext);

    this.cleanupListeners = () => {
      this.target.removeEventListener('pointerdown', onDown);
      this.target.removeEventListener('pointermove', onMove);
      this.target.removeEventListener('pointerup', onUp);
      this.target.removeEventListener('pointercancel', onCancel);
      this.target.removeEventListener('lostpointercapture', onCancel);
      this.target.removeEventListener('contextmenu', preventContext);
      this.points.clear();
    };
  }

  private emit(kind: TouchEventKind, changedId: number, atMs: number, changed = this.points.get(changedId)!): void {
    this.onChange({
      kind,
      changedId,
      changed: { ...changed },
      points: this.getPoints(),
      atMs,
    });
  }

  getPoints(): readonly TouchPoint[] {
    return Array.from(this.points.values(), p => ({ ...p }));
  }

  clear(): void {
    this.points.clear();
  }

  destroy(): void {
    this.cleanupListeners();
  }
}
