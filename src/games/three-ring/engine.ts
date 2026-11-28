import type { TouchPoint } from '../../core/touch-tracker.ts';
import { clampToSafeArea, DEFAULT_SAFE_MARGINS } from '../../core/touch-tracker.ts';

export type ThreeRingMode = 'together' | 'one-by-one' | 'twist';
export type ThreeRingPhase = 'idle' | 'calibrating' | 'playing' | 'paused_lift' | 'complete';

export interface ColorSlot {
  index: number;
  label: string;
  color: string;
  homeX: number;
  homeY: number;
  fingerX: number;
  fingerY: number;
  dotX: number;
  dotY: number;
  pointerId: number | null;
  inCenter: boolean;
  inHome: boolean;
  mergedInCenter: boolean;
}

export interface ThreeRingMetrics {
  cyclesCompleted: number;
  totalCycles: number;
  anchorHeldCount: number;
  anchorDriftCount: number;
  liftPauseCount: number;
}

export interface TwistState {
  centerX: number;
  centerY: number;
  radius: number;
  currentDeg: number;
  targetDeg: number;
  inGoal: boolean;
}

export interface ThreeRingState {
  phase: ThreeRingPhase;
  mode: ThreeRingMode;
  subStep: 'in' | 'out';
  activeSlotIndex: number; // used in one-by-one mode
  centerRing: { x: number; y: number; radius: number };
  twist: TwistState;
  anchorRadiusPx: number;
  reachMarginPx: number;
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

const TWIST_STAGE_TARGETS_DEG = [65, -65, 95] as const;

function normalizeAngleRad(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a <= -Math.PI) a += Math.PI * 2;
  return a;
}

export class ThreeRingEngine {
  readonly totalCycles = 3;
  private width = 360;
  private height = 560;
  private mode: ThreeRingMode = 'together';
  private phase: ThreeRingPhase = 'idle';
  private subStep: 'in' | 'out' = 'in';
  private activeSlotIndex = 0;
  private cyclesCompleted = 0;
  private anchorRadiusPx = 60;
  private reachMarginPx = 55;
  private customCenterRadiusPx: number | null = null;

  private centerRing = { x: 180, y: 180, radius: 52 };
  private slots: ColorSlot[] = SLOT_DEFS.map((def, index) => ({
    index,
    label: def.label,
    color: def.color,
    homeX: 90 + index * 90,
    homeY: 380,
    fingerX: 90 + index * 90,
    fingerY: 380,
    dotX: 90 + index * 90,
    dotY: 380,
    pointerId: null,
    inCenter: false,
    inHome: true,
    mergedInCenter: false,
  }));

  private calibCandidateStartMs: number | null = null;
  private calibSeeds: { id: number; x: number; y: number }[] = [];
  private holdSinceMs: number | null = null;
  private fingerCount = 0;
  private anchorWasOut = false;
  private mergedInCurrentCycle = false;

  private anchorHeldCount = 0;
  private anchorDriftCount = 0;
  private liftPauseCount = 0;

  private twistCenter = { x: 180, y: 380, radius: 92 };
  private twistAngleDeg = 0;
  private prevTwistFingerAngles = new Map<number, number>();
  private rng: () => number;

  constructor(width = 360, height = 560, mode: ThreeRingMode = 'together', rng: () => number = Math.random) {
    this.rng = rng;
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
    this.anchorRadiusPx = Math.max(36, Math.min(95, Math.round(px)));
  }

  setReachMarginPx(px: number): void {
    this.reachMarginPx = Math.max(0, Math.min(95, Math.round(px)));
  }

  setCenterRadiusPx(px: number | null): void {
    this.customCenterRadiusPx = px === null ? null : Math.max(36, Math.min(95, Math.round(px)));
    this.resize(this.width, this.height);
  }

  getDefaultCenterRadiusPx(): number {
    return Math.round(Math.max(44, Math.min(58, Math.min(this.width, this.height) * 0.135)));
  }

  private getGoalBounds(radius: number): { minX: number; maxX: number; minY: number; maxY: number } {
    const padX = Math.max(48, this.width * 0.14) + radius;
    const padTop = Math.max(46, this.height * 0.11) + radius;
    const padBottom = Math.max(52, this.height * 0.12) + radius;
    const minX = Math.min(this.width * 0.5, padX);
    const maxX = Math.max(this.width * 0.5, this.width - padX);
    const minY = Math.min(this.height * 0.5, padTop);
    const maxY = Math.max(this.height * 0.5, this.height - padBottom);
    return { minX, maxX, minY, maxY };
  }

  resize(width: number, height: number): void {
    const oldW = this.width;
    const oldH = this.height;
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    const radius = this.customCenterRadiusPx ?? this.getDefaultCenterRadiusPx();
    const sx = this.width / oldW;
    const sy = this.height / oldH;
    for (const s of this.slots) {
      const h = clampToSafeArea(s.homeX * sx, s.homeY * sy, this.width, this.height, 34, DEFAULT_SAFE_MARGINS);
      s.homeX = h.x;
      s.homeY = h.y;
      if (this.phase !== 'playing') {
        s.fingerX = h.x;
        s.fingerY = h.y;
        s.dotX = h.x;
        s.dotY = h.y;
      }
    }
    const { minX, maxX, minY, maxY } = this.getGoalBounds(radius);
    this.centerRing = {
      x: Math.round(Math.max(minX, Math.min(maxX, this.centerRing.x * sx))),
      y: Math.round(Math.max(minY, Math.min(maxY, this.centerRing.y * sy))),
      radius,
    };
  }

  private placeCenterRingForStage(stageIndex: number, radius = this.centerRing.radius): void {
    const { minX, maxX, minY, maxY } = this.getGoalBounds(radius);
    const spanX = Math.max(0, maxX - minX);
    const spanY = Math.max(0, maxY - minY);
    const minHomeClearance = radius + 58;
    const minMoveFromPrev = Math.min(110, Math.max(60, spanX * 0.45));
    const prevX = this.centerRing.x;
    const prevY = this.centerRing.y;

    let chosen = { x: (minX + maxX) * 0.5, y: (minY + maxY) * 0.5 };
    let bestScore = -Infinity;

    for (let i = 0; i < 48; i++) {
      const cx = minX + this.rng() * spanX;
      const cy = minY + this.rng() * spanY;
      const minHomeDist = Math.min(...this.slots.map((s) => Math.hypot(cx - s.homeX, cy - s.homeY)));
      const movedFromPrev = Math.hypot(cx - prevX, cy - prevY);
      const clearOk = minHomeDist >= minHomeClearance;
      const moveOk = stageIndex === 0 || movedFromPrev >= minMoveFromPrev;

      if (clearOk && moveOk) {
        chosen = { x: cx, y: cy };
        break;
      }

      const score = (clearOk ? 1000 : minHomeDist) + (moveOk ? 300 : movedFromPrev);
      if (score > bestScore) {
        bestScore = score;
        chosen = { x: cx, y: cy };
      }
    }

    this.centerRing = {
      x: Math.round(chosen.x),
      y: Math.round(chosen.y),
      radius,
    };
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
    this.mergedInCurrentCycle = false;
    this.twistAngleDeg = 0;
    this.prevTwistFingerAngles.clear();
    for (const s of this.slots) {
      s.pointerId = null;
      s.mergedInCenter = false;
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
    this.placeCenterRingForStage(0);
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
    this.mergedInCurrentCycle = false;
    this.twistAngleDeg = 0;
    this.prevTwistFingerAngles.clear();
    this.placeCenterRingForStage(0);
    for (const s of this.slots) {
      s.pointerId = null;
      s.fingerX = s.homeX;
      s.fingerY = s.homeY;
      s.dotX = s.homeX;
      s.dotY = s.homeY;
      s.inCenter = false;
      s.inHome = true;
      s.mergedInCenter = false;
    }
  }

  private applyHomes(pts: readonly { id?: number; x: number; y: number }[]): void {
    const sorted = [...pts].sort((a, b) => a.x - b.x);
    sorted.forEach((p, idx) => {
      const clamped = clampToSafeArea(p.x, p.y, this.width, this.height, 34, DEFAULT_SAFE_MARGINS);
      this.slots[idx].homeX = clamped.x;
      this.slots[idx].homeY = clamped.y;
      this.slots[idx].fingerX = clamped.x;
      this.slots[idx].fingerY = clamped.y;
      this.slots[idx].dotX = clamped.x;
      this.slots[idx].dotY = clamped.y;
      this.slots[idx].pointerId = p.id ?? null;
      this.slots[idx].inCenter = false;
      this.slots[idx].inHome = true;
      this.slots[idx].mergedInCenter = false;
    });
    this.updateTwistGeometry();
  }

  private updateTwistGeometry(): void {
    const cx = (this.slots[0].homeX + this.slots[1].homeX + this.slots[2].homeX) / 3;
    const cy = (this.slots[0].homeY + this.slots[1].homeY + this.slots[2].homeY) / 3;
    const avgDist =
      (Math.hypot(this.slots[0].homeX - cx, this.slots[0].homeY - cy) +
        Math.hypot(this.slots[1].homeX - cx, this.slots[1].homeY - cy) +
        Math.hypot(this.slots[2].homeX - cx, this.slots[2].homeY - cy)) /
      3;
    const radius = Math.max(70, Math.min(132, avgDist + 16));
    const clamped = clampToSafeArea(cx, cy, this.width, this.height, Math.min(80, radius * 0.6), DEFAULT_SAFE_MARGINS);
    this.twistCenter = {
      x: clamped.x,
      y: clamped.y,
      radius,
    };
  }

  private matchThreePointersToHomes(points: readonly TouchPoint[]): void {
    const three = points.slice(0, 3);
    const perms: readonly [number, number, number][] = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];
    let bestPerm = perms[0];
    let bestCost = Infinity;
    for (const perm of perms) {
      const cost =
        Math.hypot(three[perm[0]].x - this.slots[0].homeX, three[perm[0]].y - this.slots[0].homeY) +
        Math.hypot(three[perm[1]].x - this.slots[1].homeX, three[perm[1]].y - this.slots[1].homeY) +
        Math.hypot(three[perm[2]].x - this.slots[2].homeX, three[perm[2]].y - this.slots[2].homeY);
      if (cost < bestCost) {
        bestCost = cost;
        bestPerm = perm;
      }
    }
    for (let i = 0; i < 3; i++) {
      this.slots[i].pointerId = three[bestPerm[i]].id;
      this.slots[i].mergedInCenter = false;
    }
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

    // Reconcile existing pointerIds; detect capacitive touch merge near centerRing in together mode.
    for (const s of this.slots) {
      if (s.pointerId !== null && !points.some((p) => p.id === s.pointerId)) {
        const wasNearCenter =
          Math.hypot(s.fingerX - this.centerRing.x, s.fingerY - this.centerRing.y) <=
            this.centerRing.radius + this.reachMarginPx + 24 || s.inCenter;
        const nearActivePoint = points.some((p) => Math.hypot(p.x - s.fingerX, p.y - s.fingerY) <= 95);
        if (this.mode === 'together' && this.subStep === 'in' && wasNearCenter && nearActivePoint) {
          s.mergedInCenter = true;
          this.mergedInCurrentCycle = true;
        }
        s.pointerId = null;
      }
    }

    // After a touch merge in together mode, remap returning 3 pointers cleanly to the 3 home circles.
    if (this.mode === 'together' && this.subStep === 'out' && this.mergedInCurrentCycle && points.length >= 3) {
      this.matchThreePointersToHomes(points);
      this.mergedInCurrentCycle = false;
    }

    // Assign unassigned pointers to nearest unassigned slot.
    const freePointers = points.filter((p) => !this.slots.some((s) => s.pointerId === p.id));
    for (const p of freePointers) {
      let bestSlot: ColorSlot | null = null;
      let bestDist = Infinity;
      for (const s of this.slots) {
        if (s.pointerId !== null) continue;
        const dFinger = Math.hypot(p.x - s.fingerX, p.y - s.fingerY);
        const dHome = Math.hypot(p.x - s.homeX, p.y - s.homeY);
        const minD = Math.min(dFinger, dHome);
        if (minD < bestDist) {
          bestDist = minD;
          bestSlot = s;
        }
      }
      if (bestSlot && (bestDist <= 160 || (this.mode !== 'one-by-one' && points.length >= 2))) {
        bestSlot.pointerId = p.id;
        bestSlot.mergedInCenter = false;
      }
    }

    // Twist mode tracks 3-finger rotation around their live centroid (immune to pure translation).
    if (this.mode === 'twist') {
      for (const s of this.slots) {
        if (s.pointerId !== null) {
          const p = points.find((pt) => pt.id === s.pointerId);
          if (p) {
            const clamped = clampToSafeArea(p.x, p.y, this.width, this.height, 20, DEFAULT_SAFE_MARGINS);
            s.fingerX = clamped.x;
            s.fingerY = clamped.y;
            s.dotX = clamped.x;
            s.dotY = clamped.y;
          }
        }
      }

      const allAttachedTwist = this.slots.every((s) => s.pointerId !== null);
      if (this.phase === 'playing' && !allAttachedTwist) {
        this.phase = 'paused_lift';
        this.holdSinceMs = null;
        this.liftPauseCount += 1;
        this.prevTwistFingerAngles.clear();
        return {};
      }
      if (this.phase === 'paused_lift' && allAttachedTwist) {
        this.phase = 'playing';
        this.prevTwistFingerAngles.clear();
        for (const s of this.slots) {
          const cx = (this.slots[0].fingerX + this.slots[1].fingerX + this.slots[2].fingerX) / 3;
          const cy = (this.slots[0].fingerY + this.slots[1].fingerY + this.slots[2].fingerY) / 3;
          this.prevTwistFingerAngles.set(s.index, Math.atan2(s.fingerY - cy, s.fingerX - cx));
        }
        return { sound: 'grab' };
      }

      if (this.phase === 'playing' && allAttachedTwist) {
        const cx = (this.slots[0].fingerX + this.slots[1].fingerX + this.slots[2].fingerX) / 3;
        const cy = (this.slots[0].fingerY + this.slots[1].fingerY + this.slots[2].fingerY) / 3;
        let sumDeltaRad = 0;
        let countDelta = 0;
        for (const s of this.slots) {
          const angle = Math.atan2(s.fingerY - cy, s.fingerX - cx);
          const prev = this.prevTwistFingerAngles.get(s.index);
          if (prev !== undefined) {
            const delta = normalizeAngleRad(angle - prev);
            if (Math.abs(delta) < 0.75) {
              sumDeltaRad += delta;
              countDelta += 1;
            }
          }
          this.prevTwistFingerAngles.set(s.index, angle);
        }
        if (countDelta > 0) {
          const avgDeg = ((sumDeltaRad / countDelta) * 180) / Math.PI;
          this.twistAngleDeg = Math.max(-180, Math.min(180, this.twistAngleDeg + avgDeg));
        }
      }
      return {};
    }

    // Update finger coordinates and map to visual dot coordinates (Game-2 style reach amplification).
    const activeLeader = this.slots.find((s) => s.pointerId !== null && s.inCenter);
    for (const s of this.slots) {
      if (s.pointerId !== null) {
        const p = points.find((pt) => pt.id === s.pointerId);
        if (p) {
          const clamped = clampToSafeArea(p.x, p.y, this.width, this.height, 20, DEFAULT_SAFE_MARGINS);
          s.fingerX = clamped.x;
          s.fingerY = clamped.y;
          s.mergedInCenter = false;
        }
      }

      if (s.mergedInCenter && activeLeader) {
        const sector = this.getTargetInCenterPoint(s.index);
        s.dotX = sector.x;
        s.dotY = sector.y;
      } else {
        if (s.mergedInCenter && points.length === 0) {
          s.mergedInCenter = false;
        }
        const homeDx = s.homeX - this.centerRing.x;
        const homeDy = s.homeY - this.centerRing.y;
        const homeDist = Math.max(1, Math.hypot(homeDx, homeDy));
        const dx = s.fingerX - this.centerRing.x;
        const dy = s.fingerY - this.centerRing.y;
        const fingerDist = Math.hypot(dx, dy);

        // Goal trigger radius stays comfortably outside the small target so 3 fingers don't collide.
        const baseTrigger = Math.max(this.centerRing.radius + this.reachMarginPx, homeDist * 0.42);
        const goalTriggerDist = Math.min(homeDist * 0.72, baseTrigger);
        const denom = Math.max(18, homeDist - goalTriggerDist);
        const pullProgress = Math.max(0, Math.min(1, (homeDist - fingerDist) / denom));

        const targetInRadius = this.centerRing.radius * 0.36;
        if (pullProgress <= 0) {
          s.dotX = s.fingerX;
          s.dotY = s.fingerY;
        } else if (fingerDist > 0.001) {
          const mappedDist = homeDist + (targetInRadius - homeDist) * pullProgress;
          const clampedDot = clampToSafeArea(
            this.centerRing.x + (dx / fingerDist) * mappedDist,
            this.centerRing.y + (dy / fingerDist) * mappedDist,
            this.width,
            this.height,
            24,
            DEFAULT_SAFE_MARGINS,
          );
          s.dotX = clampedDot.x;
          s.dotY = clampedDot.y;
        } else {
          s.dotX = this.centerRing.x;
          s.dotY = this.centerRing.y;
        }
      }

      s.inCenter =
        s.mergedInCenter ||
        Math.hypot(s.dotX - this.centerRing.x, s.dotY - this.centerRing.y) <= this.centerRing.radius - 4;
      s.inHome = Math.hypot(s.fingerX - s.homeX, s.fingerY - s.homeY) <= this.anchorRadiusPx;
    }

    const allSatisfiedAttachment = this.slots.every(
      (s) => s.pointerId !== null || (this.mode === 'together' && this.subStep === 'in' && s.mergedInCenter),
    );
    if (this.phase === 'playing' && !allSatisfiedAttachment) {
      // During 'out' in together mode, allow fingers separating from a merge without counting a lift pause if >=1 finger is down.
      if (!(this.mode === 'together' && this.subStep === 'out' && points.length >= 1 && points.length < 3)) {
        this.phase = 'paused_lift';
        this.holdSinceMs = null;
        this.liftPauseCount += 1;
        return {};
      }
    }
    if (this.phase === 'paused_lift' && allSatisfiedAttachment) {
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

  getTargetInCenterPoint(slotIndex: number): { x: number; y: number } {
    const slot = this.slots[slotIndex];
    const dx = slot.homeX - this.centerRing.x;
    const dy = slot.homeY - this.centerRing.y;
    const len = Math.max(1, Math.hypot(dx, dy));
    const offset = this.centerRing.radius * 0.44;
    return {
      x: this.centerRing.x + (dx / len) * offset,
      y: this.centerRing.y + (dy / len) * offset,
    };
  }

  tick(nowMs: number): ThreeRingStepResult {
    if (this.phase === 'calibrating') {
      if (this.calibCandidateStartMs !== null && this.calibSeeds.length === 3 && nowMs - this.calibCandidateStartMs >= 350) {
        this.applyHomes(this.calibSeeds);
        this.placeCenterRingForStage(0);
        this.twistAngleDeg = 0;
        this.prevTwistFingerAngles.clear();
        if (this.mode === 'twist') {
          const cx = (this.slots[0].fingerX + this.slots[1].fingerX + this.slots[2].fingerX) / 3;
          const cy = (this.slots[0].fingerY + this.slots[1].fingerY + this.slots[2].fingerY) / 3;
          for (const s of this.slots) {
            this.prevTwistFingerAngles.set(s.index, Math.atan2(s.fingerY - cy, s.fingerX - cx));
          }
        }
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

    const allReady = this.slots.every(
      (s) => s.pointerId !== null || (this.mode === 'together' && this.subStep === 'in' && s.mergedInCenter),
    );
    if (!allReady) {
      this.holdSinceMs = null;
      return {};
    }

    let goalMet = false;
    if (this.mode === 'twist') {
      const targetDeg = TWIST_STAGE_TARGETS_DEG[this.cyclesCompleted % TWIST_STAGE_TARGETS_DEG.length];
      goalMet =
        targetDeg >= 0
          ? this.twistAngleDeg >= targetDeg - 14 && this.twistAngleDeg <= targetDeg + 35
          : this.twistAngleDeg <= targetDeg + 14 && this.twistAngleDeg >= targetDeg - 35;
    } else if (this.mode === 'together') {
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
    if (nowMs - this.holdSinceMs < 120) return {};

    this.holdSinceMs = null;
    if (this.mode === 'twist') {
      this.cyclesCompleted += 1;
      this.twistAngleDeg = 0;
      this.prevTwistFingerAngles.clear();
      if (this.cyclesCompleted >= this.totalCycles) {
        this.phase = 'complete';
        return { sound: 'complete', cycleCleared: true, allCleared: true };
      }
      return { sound: 'score', cycleCleared: true, allCleared: false };
    }
    if (this.mode === 'together') {
      if (this.subStep === 'in') {
        this.subStep = 'out';
        for (const s of this.slots) s.mergedInCenter = false;
        return { sound: 'grab' };
      }
      this.subStep = 'in';
      this.mergedInCurrentCycle = false;
      this.cyclesCompleted += 1;
      if (this.cyclesCompleted >= this.totalCycles) {
        this.phase = 'complete';
        return { sound: 'complete', cycleCleared: true, allCleared: true };
      }
      this.placeCenterRingForStage(this.cyclesCompleted);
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
      this.placeCenterRingForStage(this.cyclesCompleted);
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
        ? Math.max(0, Math.min(1, (nowMs - this.holdSinceMs) / 120))
        : 0;

    const targetTwistDeg = TWIST_STAGE_TARGETS_DEG[this.cyclesCompleted % TWIST_STAGE_TARGETS_DEG.length];
    const inTwistGoal =
      targetTwistDeg >= 0
        ? this.twistAngleDeg >= targetTwistDeg - 14 && this.twistAngleDeg <= targetTwistDeg + 35
        : this.twistAngleDeg <= targetTwistDeg + 14 && this.twistAngleDeg >= targetTwistDeg - 35;

    let guidance = '';
    if (this.phase === 'calibrating') {
      guidance =
        this.fingerCount < 3
          ? `画面の楽な場所に 3本のゆびを おいてね（いま ${this.fingerCount}本）`
          : 'そのまま少し じっとしてね…';
    } else if (this.phase === 'paused_lift') {
      guidance = 'ゆびが はなれたよ！ 3つの●の上に ゆびをもどしてね';
    } else if (this.phase === 'playing') {
      if (this.mode === 'twist') {
        if (inTwistGoal) {
          guidance = 'ぴったり！ そのまま少しキープ';
        } else {
          guidance =
            targetTwistDeg >= 0
              ? '3本のゆびで フタをつまんで みぎ（時計回り ↻）にひねろう！'
              : '3本のゆびで フタをつまんで ひだり（反時計回り ↺）にひねろう！';
        }
      } else if (this.mode === 'together') {
        if (this.subStep === 'in') {
          guidance = '3つの●を いっしょに みどりのゴール〇へ いれよう！';
        } else {
          const allAttached = this.slots.every((s) => s.pointerId !== null);
          guidance = allAttached
            ? '3つの●を 元の場所へ そろえて もどそう！'
            : 'ゆびを 3本にひらいて 元のまるへ もどそう！';
        }
      } else {
        const active = this.slots[this.activeSlotIndex];
        const anchorsOut = this.slots.some((s) => s.index !== this.activeSlotIndex && !s.inHome);
        if (anchorsOut) {
          guidance = `ほかの2本は 外のまるの中にとめて、${active.label} だけ動かそう`;
        } else {
          guidance =
            this.subStep === 'in'
              ? `ほかの2本はそのままで、「${active.label}」だけ みどりのゴール〇へ！`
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
      twist: {
        centerX: this.twistCenter.x,
        centerY: this.twistCenter.y,
        radius: this.twistCenter.radius,
        currentDeg: Math.round(this.twistAngleDeg),
        targetDeg: targetTwistDeg,
        inGoal: inTwistGoal,
      },
      anchorRadiusPx: this.anchorRadiusPx,
      reachMarginPx: this.reachMarginPx,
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
