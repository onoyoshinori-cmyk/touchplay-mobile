import type { TouchPoint } from '../../core/touch-tracker.ts';
import { clampToSafeArea, DEFAULT_SAFE_MARGINS } from '../../core/touch-tracker.ts';

export type ThreeRingMode = 'together' | 'one-by-one';
export type ThreeRingPhase = 'idle' | 'calibrating' | 'playing' | 'paused_lift' | 'complete';

export interface ColorSlot {
  index: number;
  label: string;
  color: string;
  homeX: number;
  homeY: number;
  dotX: number;
  dotY: number;
  pointerId: number | null;
  inCenter: boolean;
  inHome: boolean;
}

export interface ThreeRingMetrics {
  cyclesCompleted: number;
  totalCycles: number;
  anchorHeldCount: number;
  anchorDriftCount: number;
  liftPauseCount: number;
}

export interface ThreeRingState {
  phase: ThreeRingPhase;
  mode: ThreeRingMode;
  subStep: 'in' | 'out';
  activeSlotIndex: number; // used in one-by-one mode
  centerRing: { x: number; y: number; radius: number };
  anchorRadiusPx: number;
  calibrationProgress: number;
  holdProgress: number;
  slots: readonly ColorSlot[];
  fingerCount: number;
  guidance: string;
  metrics: ThreeRingMetrics;
}

export interface ThreeRingStepResult {
  sound?: 'ready' | 'score' | 'complete' | 'grab';
  cycleCleared?: boolean;
  allCleared?: boolean;
}

const SLOT_DEFS = [
  { label: 'あか', color: '#ff595e' },
  { label: 'あお', color: '#1982c4' },
  { label: 'きいろ', color: '#ffca3a' },
] as const;

export class ThreeRingEngine {
  readonly totalCycles = 3;
  private width = 360;
  private height = 560;
  private mode: ThreeRingMode = 'together';
  private phase: ThreeRingPhase = 'idle';
  private subStep: 'in' | 'out' = 'in';
  private activeSlotIndex = 0;
  private cyclesCompleted = 0;
  private anchorRadiusPx = 50;

  private centerRing = { x: 180, y: 180, radius: 74 };
  private slots: ColorSlot[] = SLOT_DEFS.map((def, index) => ({
    index,
    label: def.label,
    color: def.color,
    homeX: 90 + index * 90,
    homeY: 380,
    dotX: 90 + index * 90,
    dotY: 380,
    pointerId: null,
    inCenter: false,
    inHome: true,
  }));

  private calibCandidateStartMs: number | null = null;
  private calibSeeds: { id: number; x: number; y: number }[] = [];
  private holdSinceMs: number | null = null;
  private fingerCount = 0;
  private anchorWasOut = false;

  private anchorHeldCount = 0;
  private anchorDriftCount = 0;
  private liftPauseCount = 0;

  constructor(width = 360, height = 560, mode: ThreeRingMode = 'together') {
    this.resize(width, height);
    this.mode = mode;
  }

  setMode(mode: ThreeRingMode): void {
    this.mode = mode;
    if (this.phase === 'playing' || this.phase === 'paused_lift' || this.phase === 'complete') {
      this.restartWithCurrentHomes();
    }
  }

  setAnchorRadiusPx(px: number): void {
    this.anchorRadiusPx = Math.max(32, Math.min(82, Math.round(px)));
  }

  resize(width: number, height: number): void {
    const oldW = this.width;
    const oldH = this.height;
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    const radius = Math.max(58, Math.min(84, Math.min(this.width, this.height) * 0.17));
    this.centerRing = {
      x: this.width * 0.5,
      y: Math.max(DEFAULT_SAFE_MARGINS.top + radius + 12, this.height * 0.34),
      radius,
    };
    const sx = this.width / oldW;
    const sy = this.height / oldH;
    for (const s of this.slots) {
      const h = clampToSafeArea(s.homeX * sx, s.homeY * sy, this.width, this.height, 34, DEFAULT_SAFE_MARGINS);
      s.homeX = h.x;
      s.homeY = h.y;
      if (this.phase !== 'playing') {
        s.dotX = h.x;
        s.dotY = h.y;
      }
    }
  }

  startCalibration(): void {
    this.phase = 'calibrating';
    this.calibCandidateStartMs = null;
    this.calibSeeds = [];
    this.holdSinceMs = null;
    this.cyclesCompleted = 0;
    this.subStep = 'in';
    this.activeSlotIndex = 0;
    this.anchorHeldCount = 0;
    this.anchorDriftCount = 0;
    this.liftPauseCount = 0;
    this.anchorWasOut = false;
    for (const s of this.slots) {
      s.pointerId = null;
    }
  }

  /** Helper for single-pointer desktop testing or quick reset to a balanced default triangle. */
  useFallbackTriangleHomes(): void {
    const cx = this.width * 0.5;
    const cy = Math.min(this.height - 90, this.centerRing.y + this.centerRing.radius + 115);
    const spread = Math.min(110, this.width * 0.28);
    const pts = [
      { x: cx - spread, y: cy + 28 },
      { x: cx, y: cy - 34 },
      { x: cx + spread, y: cy + 28 },
    ];
    this.applyHomes(pts);
    this.phase = 'playing';
    this.subStep = 'in';
    this.activeSlotIndex = 0;
    this.cyclesCompleted = 0;
    this.holdSinceMs = null;
  }

  restartWithCurrentHomes(): void {
    this.phase = 'playing';
    this.subStep = 'in';
    this.activeSlotIndex = 0;
    this.cyclesCompleted = 0;
    this.holdSinceMs = null;
    this.anchorHeldCount = 0;
    this.anchorDriftCount = 0;
    this.liftPauseCount = 0;
    this.anchorWasOut = false;
    for (const s of this.slots) {
      s.pointerId = null;
      s.dotX = s.homeX;
      s.dotY = s.homeY;
      s.inCenter = false;
      s.inHome = true;
    }
  }

  private applyHomes(pts: readonly { x: number; y: number }[]): void {
    const sorted = [...pts].sort((a, b) => a.x - b.x);
    sorted.forEach((p, idx) => {
      const clamped = clampToSafeArea(p.x, p.y, this.width, this.height, 34, DEFAULT_SAFE_MARGINS);
      this.slots[idx].homeX = clamped.x;
      this.slots[idx].homeY = clamped.y;
      this.slots[idx].dotX = clamped.x;
      this.slots[idx].dotY = clamped.y;
      this.slots[idx].pointerId = null;
      this.slots[idx].inCenter = false;
      this.slots[idx].inHome = true;
    });
  }

  onPointersChange(points: readonly TouchPoint[], nowMs: number): ThreeRingStepResult {
    this.fingerCount = points.length;

    if (this.phase === 'calibrating') {
      if (points.length < 3) {
        this.calibCandidateStartMs = null;
        this.calibSeeds = [];
        return {};
      }
      const three = points.slice(0, 3);
      const minPairDist = Math.min(
        Math.hypot(three[0].x - three[1].x, three[0].y - three[1].y),
        Math.hypot(three[1].x - three[2].x, three[1].y - three[2].y),
        Math.hypot(three[0].x - three[2].x, three[0].y - three[2].y),
      );
      if (minPairDist < 36) {
        this.calibCandidateStartMs = null;
        this.calibSeeds = [];
        return {};
      }
      const sameIds =
        this.calibSeeds.length === 3 &&
        this.calibSeeds.every((seed) => {
          const cur = three.find((p) => p.id === seed.id);
          return cur && Math.hypot(cur.x - seed.x, cur.y - seed.y) < 22;
        });
      if (!sameIds) {
        this.calibCandidateStartMs = nowMs;
        this.calibSeeds = three.map((p) => ({ id: p.id, x: p.x, y: p.y }));
      }
      return {};
    }

    if (this.phase !== 'playing' && this.phase !== 'paused_lift') return {};

    // Reconcile existing pointerIds.
    for (const s of this.slots) {
      if (s.pointerId !== null && !points.some((p) => p.id === s.pointerId)) {
        s.pointerId = null;
      }
    }

    // Assign unassigned pointers to nearest unassigned slot (within generous 85px or nearest).
    const freePointers = points.filter((p) => !this.slots.some((s) => s.pointerId === p.id));
    for (const p of freePointers) {
      let bestSlot: ColorSlot | null = null;
      let bestDist = Infinity;
      for (const s of this.slots) {
        if (s.pointerId !== null) continue;
        const d = Math.hypot(p.x - s.dotX, p.y - s.dotY);
        const dHome = Math.hypot(p.x - s.homeX, p.y - s.homeY);
        const minD = Math.min(d, dHome);
        if (minD < bestDist) {
          bestDist = minD;
          bestSlot = s;
        }
      }
      if (bestSlot && bestDist <= 95) {
        bestSlot.pointerId = p.id;
      }
    }

    // Update dot coordinates for attached pointers.
    for (const s of this.slots) {
      if (s.pointerId !== null) {
        const p = points.find((pt) => pt.id === s.pointerId);
        if (p) {
          const clamped = clampToSafeArea(p.x, p.y, this.width, this.height, 26, DEFAULT_SAFE_MARGINS);
          s.dotX = clamped.x;
          s.dotY = clamped.y;
        }
      }
      s.inCenter = Math.hypot(s.dotX - this.centerRing.x, s.dotY - this.centerRing.y) <= this.centerRing.radius - 8;
      s.inHome = Math.hypot(s.dotX - s.homeX, s.dotY - s.homeY) <= this.anchorRadiusPx;
    }

    const allAttached = this.slots.every((s) => s.pointerId !== null);
    if (this.phase === 'playing' && !allAttached) {
      this.phase = 'paused_lift';
      this.holdSinceMs = null;
      this.liftPauseCount += 1;
      return {};
    }
    if (this.phase === 'paused_lift' && allAttached) {
      this.phase = 'playing';
      return { sound: 'grab' };
    }

    if (this.phase === 'playing' && this.mode === 'one-by-one') {
      const anchorsOk = this.slots.every((s) => s.index === this.activeSlotIndex || s.inHome);
      if (!anchorsOk && !this.anchorWasOut) {
        this.anchorWasOut = true;
        this.anchorDriftCount += 1;
      } else if (anchorsOk) {
        this.anchorWasOut = false;
      }
    }
    return {};
  }

  tick(nowMs: number): ThreeRingStepResult {
    if (this.phase === 'calibrating') {
      if (this.calibCandidateStartMs !== null && this.calibSeeds.length === 3 && nowMs - this.calibCandidateStartMs >= 350) {
        this.applyHomes(this.calibSeeds);
        this.phase = 'playing';
        this.subStep = 'in';
        this.activeSlotIndex = 0;
        this.cyclesCompleted = 0;
        this.holdSinceMs = null;
        return { sound: 'ready' };
      }
      return {};
    }

    if (this.phase !== 'playing') {
      this.holdSinceMs = null;
      return {};
    }

    const allAttached = this.slots.every((s) => s.pointerId !== null);
    if (!allAttached) {
      this.holdSinceMs = null;
      return {};
    }

    let goalMet = false;
    if (this.mode === 'together') {
      goalMet =
        this.subStep === 'in'
          ? this.slots.every((s) => s.inCenter)
          : this.slots.every((s) => s.inHome);
    } else {
      const active = this.slots[this.activeSlotIndex];
      const anchorsOk = this.slots.every((s) => s.index === this.activeSlotIndex || s.inHome);
      goalMet = anchorsOk && (this.subStep === 'in' ? active.inCenter : active.inHome);
    }

    if (!goalMet) {
      this.holdSinceMs = null;
      return {};
    }

    this.holdSinceMs ??= nowMs;
    if (nowMs - this.holdSinceMs < 170) return {};

    this.holdSinceMs = null;
    if (this.mode === 'together') {
      if (this.subStep === 'in') {
        this.subStep = 'out';
        return { sound: 'grab' };
      }
      this.subStep = 'in';
      this.cyclesCompleted += 1;
      if (this.cyclesCompleted >= this.totalCycles) {
        this.phase = 'complete';
        return { sound: 'complete', cycleCleared: true, allCleared: true };
      }
      return { sound: 'score', cycleCleared: true, allCleared: false };
    }

    // one-by-one mode
    if (this.subStep === 'in') {
      this.subStep = 'out';
      return { sound: 'grab' };
    }
    this.anchorHeldCount += 1;
    this.subStep = 'in';
    this.activeSlotIndex += 1;
    if (this.activeSlotIndex >= 3) {
      this.activeSlotIndex = 0;
      this.cyclesCompleted += 1;
      if (this.cyclesCompleted >= this.totalCycles) {
        this.phase = 'complete';
        return { sound: 'complete', cycleCleared: true, allCleared: true };
      }
      return { sound: 'score', cycleCleared: true, allCleared: false };
    }
    return { sound: 'score', cycleCleared: false, allCleared: false };
  }

  getState(nowMs = performance.now()): ThreeRingState {
    const calibrationProgress =
      this.phase === 'calibrating' && this.calibCandidateStartMs !== null
        ? Math.max(0, Math.min(1, (nowMs - this.calibCandidateStartMs) / 350))
        : 0;
    const holdProgress =
      this.phase === 'playing' && this.holdSinceMs !== null
        ? Math.max(0, Math.min(1, (nowMs - this.holdSinceMs) / 170))
        : 0;

    let guidance = '';
    if (this.phase === 'calibrating') {
      guidance =
        this.fingerCount < 3
          ? `画面の楽な場所に 3本のゆびを おいてね（いま ${this.fingerCount}本）`
          : 'そのまま少し じっとしてね…';
    } else if (this.phase === 'paused_lift') {
      guidance = 'ゆびが はなれたよ！ 3つの●の上に ゆびをもどしてね';
    } else if (this.phase === 'playing') {
      if (this.mode === 'together') {
        guidance =
          this.subStep === 'in'
            ? '3つの●を いっしょに 真ん中の〇へ いれよう！'
            : '3つの●を 元の場所へ そろえて もどそう！';
      } else {
        const active = this.slots[this.activeSlotIndex];
        const anchorsOut = this.slots.some((s) => s.index !== this.activeSlotIndex && !s.inHome);
        if (anchorsOut) {
          guidance = `ほかの2本は 外のまるの中にとめて、${active.label} だけ動かそう`;
        } else {
          guidance =
            this.subStep === 'in'
              ? `ほかの2本はそのままで、「${active.label}」だけ 真ん中の〇へ！`
              : `「${active.label}」を 元のまるに もどそう！`;
        }
      }
    } else if (this.phase === 'complete') {
      guidance = '3回 できたね！';
    }

    return {
      phase: this.phase,
      mode: this.mode,
      subStep: this.subStep,
      activeSlotIndex: this.activeSlotIndex,
      centerRing: this.centerRing,
      anchorRadiusPx: this.anchorRadiusPx,
      calibrationProgress,
      holdProgress,
      slots: this.slots.map((s) => ({ ...s })),
      fingerCount: this.fingerCount,
      guidance,
      metrics: {
        cyclesCompleted: this.cyclesCompleted,
        totalCycles: this.totalCycles,
        anchorHeldCount: this.anchorHeldCount,
        anchorDriftCount: this.anchorDriftCount,
        liftPauseCount: this.liftPauseCount,
      },
    };
  }
}
