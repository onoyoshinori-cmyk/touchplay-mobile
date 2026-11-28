import type { Difficulty } from '../../core/settings.ts';
import type { TouchPoint } from '../../core/touch-tracker.ts';
import { clampToSafeArea, DEFAULT_SAFE_MARGINS } from '../../core/touch-tracker.ts';

export type PinchMode = 'pull' | 'resize';

export interface PinchRoundRecord {
  round: number;
  mode: PinchMode;
  startSpanPx: number;
  targetSpanPx: number;
  clearedSpanPx: number;
  durationMs: number;
  regrabCount: number;
}

export interface PinchOverlapState {
  phase: 'idle' | 'playing' | 'complete';
  mode: PinchMode;
  round: number;
  totalRounds: number;
  engaged: boolean;
  fingerCount: number;
  progress: number; // 0..1
  holdProgress: number; // 0..1
  targetSpanPx: number;
  currentSpanPx: number | null;
  ballAnchor: { x: number; y: number; radius: number };
  ringAnchor: { x: number; y: number; radius: number };
  displayBall: { x: number; y: number; radius: number };
  displayRing: { x: number; y: number; radius: number };
  guidance: string;
  records: readonly PinchRoundRecord[];
}

export interface PinchStepResult {
  sound?: 'grab' | 'score' | 'complete';
  roundCleared?: boolean;
  allCleared?: boolean;
}

export class PinchOverlapEngine {
  readonly totalRounds = 5;
  private width = 360;
  private height = 560;
  private difficulty: Difficulty = 'gentle';
  private mode: PinchMode = 'pull';
  private customTargetSpanPx: number | null = null;

  private phase: 'idle' | 'playing' | 'complete' = 'idle';
  private round = 1;
  private ballAnchor = { x: 110, y: 380 };
  private ringAnchor = { x: 250, y: 180 };
  private ballPointerId: number | null = null;
  private ringPointerId: number | null = null;
  private engagedStartSpan = 0;
  private currentSpan: number | null = null;
  private startResizeBallRadius = 26;
  private currentResizeBallRadius = 26;
  private targetResizeRadius = 52;
  private insideSinceMs: number | null = null;
  private roundStartedAtMs = 0;
  private regrabCount = 0;
  private records: PinchRoundRecord[] = [];
  private latestPoints: readonly TouchPoint[] = [];

  constructor(width = 360, height = 560, difficulty: Difficulty = 'gentle', mode: PinchMode = 'pull') {
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    this.difficulty = difficulty;
    this.mode = mode;
    this.setupRound(1, 0);
  }

  getTargetSpanPx(): number {
    if (this.customTargetSpanPx !== null) return this.customTargetSpanPx;
    if (this.difficulty === 'gentle') return 115;
    if (this.difficulty === 'normal') return 95;
    return 82;
  }

  setTargetSpanPx(px: number | null): void {
    this.customTargetSpanPx = px === null ? null : Math.max(65, Math.min(160, Math.round(px)));
  }

  setMode(mode: PinchMode, nowMs = 0): void {
    this.mode = mode;
    if (this.phase === 'playing') {
      this.setupRound(this.round, nowMs);
    }
  }

  setDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    this.layoutAnchors(this.round);
  }

  start(nowMs = 0): void {
    this.phase = 'playing';
    this.records = [];
    this.setupRound(1, nowMs);
  }

  private layoutAnchors(round: number): void {
    const usableW = this.width - DEFAULT_SAFE_MARGINS.left - DEFAULT_SAFE_MARGINS.right;
    const usableH = this.height - DEFAULT_SAFE_MARGINS.top - DEFAULT_SAFE_MARGINS.bottom;
    const cx = DEFAULT_SAFE_MARGINS.left + usableW * 0.5;
    const cy = DEFAULT_SAFE_MARGINS.top + usableH * 0.5;
    const dx = Math.min(95, usableW * 0.25);
    const dy = Math.min(115, usableH * 0.22);

    const angles = [-0.85, -1.25, -0.55, -1.0, -0.75];
    const ang = angles[(round - 1) % angles.length];
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const spanHalf = Math.max(85, Math.hypot(dx, dy));

    const b = clampToSafeArea(cx - cos * spanHalf, cy - sin * spanHalf, this.width, this.height, 44, DEFAULT_SAFE_MARGINS);
    const r = clampToSafeArea(cx + cos * spanHalf, cy + sin * spanHalf, this.width, this.height, 44, DEFAULT_SAFE_MARGINS);
    this.ballAnchor = b;
    this.ringAnchor = r;

    this.targetResizeRadius = this.difficulty === 'gentle' ? 60 : this.difficulty === 'normal' ? 50 : 42;
    this.startResizeBallRadius = round % 2 === 1 ? this.targetResizeRadius * 0.48 : this.targetResizeRadius * 1.55;
    this.currentResizeBallRadius = this.startResizeBallRadius;
  }

  private setupRound(round: number, nowMs: number): void {
    this.round = round;
    this.ballPointerId = null;
    this.ringPointerId = null;
    this.engagedStartSpan = 0;
    this.currentSpan = null;
    this.insideSinceMs = null;
    this.roundStartedAtMs = nowMs;
    this.regrabCount = 0;
    this.layoutAnchors(round);
  }

  private getConfig() {
    if (this.difficulty === 'gentle') {
      return { hitRadius: 72, holdMs: 140, resizeTolerance: 14 };
    }
    if (this.difficulty === 'normal') {
      return { hitRadius: 60, holdMs: 200, resizeTolerance: 10 };
    }
    return { hitRadius: 52, holdMs: 260, resizeTolerance: 7 };
  }

  onPointersChange(points: readonly TouchPoint[], nowMs: number): PinchStepResult {
    this.latestPoints = points;
    if (this.phase !== 'playing') return {};
    const { hitRadius } = this.getConfig();

    if (this.mode === 'pull') {
      const pBall = this.ballPointerId !== null ? points.find((p) => p.id === this.ballPointerId) : undefined;
      const pRing = this.ringPointerId !== null ? points.find((p) => p.id === this.ringPointerId) : undefined;

      if (!pBall) {
        if (this.ballPointerId !== null && this.ringPointerId !== null) this.regrabCount += 1;
        this.ballPointerId = null;
      }
      if (!pRing) {
        if (this.ringPointerId !== null && this.ballPointerId !== null) this.regrabCount += 1;
        this.ringPointerId = null;
      }

      // Assign free pointers to anchors if not yet assigned.
      if (this.ballPointerId === null || this.ringPointerId === null) {
        this.insideSinceMs = null;
        for (const p of points) {
          if (p.id === this.ballPointerId || p.id === this.ringPointerId) continue;
          const dBall = Math.hypot(p.x - this.ballAnchor.x, p.y - this.ballAnchor.y);
          const dRing = Math.hypot(p.x - this.ringAnchor.x, p.y - this.ringAnchor.y);
          if (this.ballPointerId === null && dBall <= hitRadius && (dBall <= dRing || this.ringPointerId !== null)) {
            this.ballPointerId = p.id;
          } else if (this.ringPointerId === null && dRing <= hitRadius) {
            this.ringPointerId = p.id;
          }
        }
        const activeB = points.find((p) => p.id === this.ballPointerId);
        const activeR = points.find((p) => p.id === this.ringPointerId);
        if (activeB && activeR) {
          const span = Math.hypot(activeB.x - activeR.x, activeB.y - activeR.y);
          this.engagedStartSpan = Math.max(span, this.getTargetSpanPx() + 30);
          this.currentSpan = span;
          return { sound: 'grab' };
        }
        this.currentSpan = null;
        return {};
      }

      const activeB = points.find((p) => p.id === this.ballPointerId)!;
      const activeR = points.find((p) => p.id === this.ringPointerId)!;
      this.currentSpan = Math.hypot(activeB.x - activeR.x, activeB.y - activeR.y);

      if (this.isSuccessConditionMet()) {
        this.insideSinceMs ??= nowMs;
      } else {
        this.insideSinceMs = null;
      }
      return {};
    }

    // Resize mode: any 2 pointers anywhere on stage.
    if (points.length < 2) {
      if (this.ballPointerId !== null && this.ringPointerId !== null) {
        this.regrabCount += 1;
      }
      this.ballPointerId = null;
      this.ringPointerId = null;
      this.currentSpan = null;
      this.insideSinceMs = null;
      return {};
    }

    const wasEngaged = this.ballPointerId !== null && this.ringPointerId !== null;
    const p1 = (this.ballPointerId !== null && points.find((p) => p.id === this.ballPointerId)) || points[0];
    const p2 =
      (this.ringPointerId !== null && points.find((p) => p.id === this.ringPointerId)) ||
      points.find((p) => p.id !== p1.id)!;

    this.ballPointerId = p1.id;
    this.ringPointerId = p2.id;
    const span = Math.max(24, Math.hypot(p1.x - p2.x, p1.y - p2.y));

    if (!wasEngaged) {
      this.engagedStartSpan = span;
      this.currentSpan = span;
      this.startResizeBallRadius = this.currentResizeBallRadius;
      return { sound: 'grab' };
    }

    this.currentSpan = span;
    const ratio = span / Math.max(30, this.engagedStartSpan);
    this.currentResizeBallRadius = Math.max(16, Math.min(130, this.startResizeBallRadius * ratio));

    if (this.isSuccessConditionMet()) {
      this.insideSinceMs ??= nowMs;
    } else {
      this.insideSinceMs = null;
    }
    return {};
  }

  private isSuccessConditionMet(): boolean {
    if (this.ballPointerId === null || this.ringPointerId === null || this.currentSpan === null) return false;
    if (this.mode === 'pull') {
      const target = this.getTargetSpanPx();
      return this.currentSpan <= target && this.currentSpan <= this.engagedStartSpan * 0.9;
    }
    const { resizeTolerance } = this.getConfig();
    return Math.abs(this.currentResizeBallRadius - this.targetResizeRadius) <= resizeTolerance;
  }

  tick(nowMs: number): PinchStepResult {
    if (this.phase !== 'playing') return {};
    if (!this.isSuccessConditionMet()) {
      this.insideSinceMs = null;
      return {};
    }
    this.insideSinceMs ??= nowMs;
    const { holdMs } = this.getConfig();
    if (nowMs - this.insideSinceMs >= holdMs) {
      this.records.push({
        round: this.round,
        mode: this.mode,
        startSpanPx: Math.round(this.engagedStartSpan),
        targetSpanPx: this.getTargetSpanPx(),
        clearedSpanPx: Math.round(this.currentSpan ?? 0),
        durationMs: Math.max(0, Math.round(nowMs - this.roundStartedAtMs)),
        regrabCount: this.regrabCount,
      });
      if (this.round >= this.totalRounds) {
        this.phase = 'complete';
        return { sound: 'complete', roundCleared: true, allCleared: true };
      }
      this.setupRound(this.round + 1, nowMs);
      return { sound: 'score', roundCleared: true, allCleared: false };
    }
    return {};
  }

  getState(): PinchOverlapState {
    const { holdMs } = this.getConfig();
    const targetSpan = this.getTargetSpanPx();
    const engaged = this.ballPointerId !== null && this.ringPointerId !== null && this.currentSpan !== null;
    let progress = 0;

    if (this.mode === 'pull' && engaged && this.currentSpan !== null) {
      const denom = Math.max(20, this.engagedStartSpan - targetSpan);
      progress = Math.max(0, Math.min(1, (this.engagedStartSpan - this.currentSpan) / denom));
    } else if (this.mode === 'resize') {
      const diff = Math.abs(this.currentResizeBallRadius - this.targetResizeRadius);
      progress = Math.max(0, Math.min(1, 1 - diff / 45));
    }

    const midX = (this.ballAnchor.x + this.ringAnchor.x) / 2;
    const midY = (this.ballAnchor.y + this.ringAnchor.y) / 2;
    const center = { x: this.width / 2, y: this.height / 2 };

    const displayBall =
      this.mode === 'pull'
        ? {
            x: this.ballAnchor.x + (midX - this.ballAnchor.x) * progress,
            y: this.ballAnchor.y + (midY - this.ballAnchor.y) * progress,
            radius: 30,
          }
        : {
            x: center.x,
            y: center.y,
            radius: this.currentResizeBallRadius,
          };

    const displayRing =
      this.mode === 'pull'
        ? {
            x: this.ringAnchor.x + (midX - this.ringAnchor.x) * progress,
            y: this.ringAnchor.y + (midY - this.ringAnchor.y) * progress,
            radius: 40,
          }
        : {
            x: center.x,
            y: center.y,
            radius: this.targetResizeRadius,
          };

    const holdProgress =
      this.insideSinceMs !== null && engaged
        ? Math.max(0, Math.min(1, (performance.now() - this.insideSinceMs) / holdMs))
        : 0;

    let guidance = '';
    if (this.mode === 'pull') {
      if (!engaged) {
        guidance =
          this.ballPointerId !== null || this.ringPointerId !== null
            ? 'もう片方のゆびも おいてね'
            : '●と〇を 2本のゆびで おさえよう';
      } else if (progress < 1) {
        guidance = 'そのまま ゆっくり 2本をちかづけよう';
      } else {
        guidance = 'かさなった！そのまま少しキープ';
      }
    } else {
      if (!engaged) {
        guidance = '2本のゆびを 画面においてみよう';
      } else if (this.isSuccessConditionMet()) {
        guidance = 'ぴったり！そのまま少しキープ';
      } else if (this.currentResizeBallRadius < this.targetResizeRadius) {
        guidance = 'ゆびを ひろげて 大きくしよう';
      } else {
        guidance = 'ゆびを とじて 小さくしよう';
      }
    }

    return {
      phase: this.phase,
      mode: this.mode,
      round: this.round,
      totalRounds: this.totalRounds,
      engaged,
      fingerCount: this.latestPoints.length,
      progress,
      holdProgress,
      targetSpanPx: targetSpan,
      currentSpanPx: this.currentSpan === null ? null : Math.round(this.currentSpan),
      ballAnchor: { ...this.ballAnchor, radius: 34 },
      ringAnchor: { ...this.ringAnchor, radius: 42 },
      displayBall,
      displayRing,
      guidance,
      records: this.records,
    };
  }
}
