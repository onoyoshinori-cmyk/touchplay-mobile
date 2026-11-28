import type { Handedness } from '../../core/settings.ts';
import type { TouchPoint } from '../../core/touch-tracker.ts';
import { clampToSafeArea, DEFAULT_SAFE_MARGINS } from '../../core/touch-tracker.ts';

export type TwoHandMode = 'thumbs' | 'four-fingers' | 'relay';

export interface TwoHandRoundRecord {
  round: number;
  mode: TwoHandMode;
  durationMs: number;
  regrabCount: number;
}

export interface TwoHandState {
  phase: 'idle' | 'playing' | 'complete';
  mode: TwoHandMode;
  round: number;
  totalRounds: number;
  relayStep: 'first' | 'second';
  relayPassed: boolean;
  ball: { x: number; y: number; radius: number };
  relayZone: { x: number; y: number; radius: number };
  goal: { x: number; y: number; radius: number };
  leftCount: number;
  rightCount: number;
  requiredPerSide: number;
  leftReady: boolean;
  rightReady: boolean;
  carrying: boolean;
  holdProgress: number;
  guidance: string;
  records: readonly TwoHandRoundRecord[];
}

export interface TwoHandStepResult {
  sound?: 'grab' | 'ready' | 'score' | 'complete';
  roundCleared?: boolean;
  allCleared?: boolean;
}

export class TwoHandGoalEngine {
  readonly totalRounds = 3;
  private width = 360;
  private height = 540;
  private mode: TwoHandMode = 'thumbs';
  private handedness: Handedness = 'right';
  private phase: 'idle' | 'playing' | 'complete' = 'idle';
  private round = 1;

  private ball = { x: 180, y: 400, radius: 28 };
  private relayZone = { x: 180, y: 270, radius: 52 };
  private goal = { x: 180, y: 120, radius: 58 };

  private leftIds: number[] = [];
  private rightIds: number[] = [];
  private relayIds: number[] = [];
  private relayStep: 'first' | 'second' = 'first';
  private waitingHandSwitch = false;
  private holdSinceMs: number | null = null;
  private roundStartedAtMs = 0;
  private regrabCount = 0;
  private records: TwoHandRoundRecord[] = [];
  private latestPoints: readonly TouchPoint[] = [];

  constructor(width = 360, height = 540, mode: TwoHandMode = 'thumbs', handedness: Handedness = 'right') {
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    this.mode = mode;
    this.handedness = handedness;
    this.setupRound(1, 0);
  }

  setMode(mode: TwoHandMode, nowMs = 0): void {
    this.mode = mode;
    if (this.phase === 'playing') {
      this.setupRound(this.round, nowMs);
    } else {
      this.layoutRound(this.round);
    }
  }

  setHandedness(handedness: Handedness): void {
    this.handedness = handedness;
  }

  resize(width: number, height: number): void {
    const oldW = this.width;
    const oldH = this.height;
    this.width = Math.max(240, width);
    this.height = Math.max(280, height);
    const sx = this.width / oldW;
    const sy = this.height / oldH;
    const b = clampToSafeArea(this.ball.x * sx, this.ball.y * sy, this.width, this.height, this.ball.radius, DEFAULT_SAFE_MARGINS);
    this.ball.x = b.x;
    this.ball.y = b.y;
    this.layoutTargets(this.round);
  }

  start(nowMs = 0): void {
    this.phase = 'playing';
    this.records = [];
    this.setupRound(1, nowMs);
  }

  private layoutTargets(round: number): void {
    const usableW = this.width - DEFAULT_SAFE_MARGINS.left - DEFAULT_SAFE_MARGINS.right;
    const usableH = this.height - DEFAULT_SAFE_MARGINS.top - DEFAULT_SAFE_MARGINS.bottom;
    const cx = DEFAULT_SAFE_MARGINS.left + usableW * 0.5;
    const goalOffsets = [0, -usableW * 0.18, usableW * 0.18];
    const gx = cx + goalOffsets[(round - 1) % goalOffsets.length];
    const gy = DEFAULT_SAFE_MARGINS.top + usableH * (this.mode === 'thumbs' ? 0.22 : 0.18);
    const gClamped = clampToSafeArea(gx, gy, this.width, this.height, this.goal.radius, DEFAULT_SAFE_MARGINS);
    this.goal.x = gClamped.x;
    this.goal.y = gClamped.y;

    this.relayZone.x = cx;
    this.relayZone.y = DEFAULT_SAFE_MARGINS.top + usableH * 0.48;
  }

  private layoutRound(round: number): void {
    this.layoutTargets(round);
    const usableW = this.width - DEFAULT_SAFE_MARGINS.left - DEFAULT_SAFE_MARGINS.right;
    const usableH = this.height - DEFAULT_SAFE_MARGINS.top - DEFAULT_SAFE_MARGINS.bottom;
    const startX =
      this.mode === 'relay'
        ? DEFAULT_SAFE_MARGINS.left + usableW * (this.handedness === 'right' ? 0.22 : 0.78)
        : DEFAULT_SAFE_MARGINS.left + usableW * 0.5;
    const startY = DEFAULT_SAFE_MARGINS.top + usableH * (this.mode === 'thumbs' ? 0.7 : 0.76);
    const b = clampToSafeArea(startX, startY, this.width, this.height, this.ball.radius, DEFAULT_SAFE_MARGINS);
    this.ball.x = b.x;
    this.ball.y = b.y;

    if (this.mode === 'relay') {
      const gx = DEFAULT_SAFE_MARGINS.left + usableW * (this.handedness === 'right' ? 0.78 : 0.22);
      const gy = DEFAULT_SAFE_MARGINS.top + usableH * 0.22;
      const gClamped = clampToSafeArea(gx, gy, this.width, this.height, this.goal.radius, DEFAULT_SAFE_MARGINS);
      this.goal.x = gClamped.x;
      this.goal.y = gClamped.y;
    }
  }

  private setupRound(round: number, nowMs: number): void {
    this.round = round;
    this.leftIds = [];
    this.rightIds = [];
    this.relayIds = [];
    this.relayStep = 'first';
    this.waitingHandSwitch = false;
    this.holdSinceMs = null;
    this.roundStartedAtMs = nowMs;
    this.regrabCount = 0;
    this.layoutRound(round);
  }

  private findClosest(candidates: readonly TouchPoint[], targetX: number, targetY: number, maxRadius: number, count: number): number[] {
    const near = candidates
      .filter((p) => Math.hypot(p.x - targetX, p.y - targetY) <= maxRadius)
      .sort((a, b) => Math.hypot(a.x - targetX, a.y - targetY) - Math.hypot(b.x - targetX, b.y - targetY));
    if (near.length < count) return near.map((p) => p.id);
    if (count === 2) {
      const span = Math.hypot(near[0].x - near[1].x, near[0].y - near[1].y);
      if (span > 165) return [near[0].id];
    }
    return near.slice(0, count).map((p) => p.id);
  }

  private centroid(ids: readonly number[], points: readonly TouchPoint[]): { x: number; y: number } {
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (const id of ids) {
      const p = points.find((pt) => pt.id === id);
      if (p) {
        sx += p.x;
        sy += p.y;
        n += 1;
      }
    }
    return n > 0 ? { x: sx / n, y: sy / n } : { x: this.ball.x, y: this.ball.y };
  }

  onPointersChange(points: readonly TouchPoint[], nowMs: number): TwoHandStepResult {
    this.latestPoints = points;
    if (this.phase !== 'playing') return {};

    if (this.mode === 'thumbs' || this.mode === 'four-fingers') {
      const req = this.mode === 'thumbs' ? 1 : 2;
      const wasCarrying = this.leftIds.length === req && this.rightIds.length === req;

      this.leftIds = this.leftIds.filter((id) => points.some((p) => p.id === id));
      this.rightIds = this.rightIds.filter((id) => points.some((p) => p.id === id));

      const handleOffset = Math.min(78, this.width * 0.2);
      if (this.leftIds.length < req) {
        const leftCandidates = points.filter((p) => !this.rightIds.includes(p.id) && p.x <= this.ball.x + 24);
        this.leftIds = this.findClosest(leftCandidates, this.ball.x - handleOffset, this.ball.y, 130, req);
      }
      if (this.rightIds.length < req) {
        const rightCandidates = points.filter((p) => !this.leftIds.includes(p.id) && p.x >= this.ball.x - 24);
        this.rightIds = this.findClosest(rightCandidates, this.ball.x + handleOffset, this.ball.y, 130, req);
      }

      const nowCarrying = this.leftIds.length === req && this.rightIds.length === req;
      if (wasCarrying && !nowCarrying) {
        this.regrabCount += 1;
        this.holdSinceMs = null;
      }

      if (nowCarrying) {
        const leftMid = this.centroid(this.leftIds, points);
        const rightMid = this.centroid(this.rightIds, points);
        const center = clampToSafeArea(
          (leftMid.x + rightMid.x) / 2,
          (leftMid.y + rightMid.y) / 2,
          this.width,
          this.height,
          this.ball.radius,
          DEFAULT_SAFE_MARGINS,
        );
        this.ball.x = center.x;
        this.ball.y = center.y;

        if (!wasCarrying) {
          return { sound: 'grab' };
        }
      }

      if (this.isGoalMet()) {
        this.holdSinceMs ??= nowMs;
      } else {
        this.holdSinceMs = null;
      }
      return {};
    }

    // Relay mode: 2-finger pinch per hand sequentially
    if (this.waitingHandSwitch) {
      if (points.length === 0) {
        this.waitingHandSwitch = false;
      } else {
        return {};
      }
    }

    const wasCarrying = this.relayIds.length === 2;
    this.relayIds = this.relayIds.filter((id) => points.some((p) => p.id === id));
    if (this.relayIds.length < 2) {
      const found = this.findClosest(points, this.ball.x, this.ball.y, 115, 2);
      if (found.length === 2) {
        this.relayIds = found;
      }
    }
    const nowCarrying = this.relayIds.length === 2;
    if (wasCarrying && !nowCarrying) {
      this.regrabCount += 1;
      this.holdSinceMs = null;
    }

    if (nowCarrying) {
      const mid = this.centroid(this.relayIds, points);
      const next = clampToSafeArea(mid.x, mid.y, this.width, this.height, this.ball.radius, DEFAULT_SAFE_MARGINS);
      this.ball.x = next.x;
      this.ball.y = next.y;
      if (!wasCarrying) return { sound: 'grab' };
    }

    if (this.isGoalMet()) {
      this.holdSinceMs ??= nowMs;
    } else {
      this.holdSinceMs = null;
    }
    return {};
  }

  private isGoalMet(): boolean {
    if (this.mode === 'thumbs' || this.mode === 'four-fingers') {
      const req = this.mode === 'thumbs' ? 1 : 2;
      if (this.leftIds.length < req || this.rightIds.length < req) return false;
      return Math.hypot(this.ball.x - this.goal.x, this.ball.y - this.goal.y) <= this.goal.radius + 10;
    }
    if (this.relayIds.length < 2) return false;
    if (this.relayStep === 'first') {
      return Math.hypot(this.ball.x - this.relayZone.x, this.ball.y - this.relayZone.y) <= this.relayZone.radius + 10;
    }
    return Math.hypot(this.ball.x - this.goal.x, this.ball.y - this.goal.y) <= this.goal.radius + 10;
  }

  tick(nowMs: number): TwoHandStepResult {
    if (this.phase !== 'playing') return {};
    if (!this.isGoalMet()) {
      this.holdSinceMs = null;
      return {};
    }
    this.holdSinceMs ??= nowMs;
    if (nowMs - this.holdSinceMs < 140) return {};

    this.holdSinceMs = null;
    if (this.mode === 'relay' && this.relayStep === 'first') {
      this.relayStep = 'second';
      this.relayIds = [];
      this.waitingHandSwitch = true;
      return { sound: 'ready' };
    }

    this.records.push({
      round: this.round,
      mode: this.mode,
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

  getState(nowMs = performance.now()): TwoHandState {
    const req = this.mode === 'thumbs' ? 1 : 2;
    const leftCount =
      this.mode === 'relay' ? (this.relayStep === 'first' ? this.relayIds.length : 0) : this.leftIds.length;
    const rightCount =
      this.mode === 'relay' ? (this.relayStep === 'second' ? this.relayIds.length : 0) : this.rightIds.length;
    const leftReady = this.mode === 'relay' ? false : leftCount >= req;
    const rightReady = this.mode === 'relay' ? false : rightCount >= req;
    const carrying = this.mode === 'relay' ? this.relayIds.length === 2 : leftReady && rightReady;
    const holdProgress =
      this.phase === 'playing' && this.holdSinceMs !== null
        ? Math.max(0, Math.min(1, (nowMs - this.holdSinceMs) / 140))
        : 0;

    let guidance = '';
    if (this.mode === 'thumbs') {
      if (!leftReady && !rightReady) {
        guidance = 'スマホを両手で持って 左右の親指を「●」におこう';
      } else if (!leftReady) {
        guidance = 'みぎ親指OK！ ひだりの親指もおこう';
      } else if (!rightReady) {
        guidance = 'ひだり親指OK！ みぎの親指もおこう';
      } else {
        guidance = 'そのまま 両手の親指をそろえて ゴール〇へ運ぼう！';
      }
    } else if (this.mode === 'four-fingers') {
      if (!leftReady && !rightReady) {
        guidance = '左右の円にある「2つの●」に それぞれ2本ずつおこう（計4本）';
      } else if (!leftReady) {
        guidance = `みぎOK！ ひだりも2つの●に2本おこう（いま ${leftCount}/2）`;
      } else if (!rightReady) {
        guidance = `ひだりOK！ みぎも2つの●に2本おこう（いま ${rightCount}/2）`;
      } else {
        guidance = '4本そろった！ いっしょに動かして ゴール〇へ運ぼう！';
      }
    } else {
      if (this.waitingHandSwitch) {
        guidance = 'ナイスパス！ 一度ゆびをはなして 反対の手にかえよう';
      } else if (this.relayStep === 'first') {
        guidance = carrying
          ? 'そのまま 真ん中のパスまるへ 運ぼう'
          : '1つめの手の「2本ゆび」で ボールをつまもう';
      } else {
        guidance = carrying
          ? 'そのまま ゴールの〇へ 運ぼう！'
          : '反対の手の「2本ゆび」で ボールをつまもう';
      }
    }

    // Also include active pointer presence hint for unused variable safety
    void this.latestPoints;

    return {
      phase: this.phase,
      mode: this.mode,
      round: this.round,
      totalRounds: this.totalRounds,
      relayStep: this.relayStep,
      relayPassed: this.relayStep === 'second',
      ball: { ...this.ball },
      relayZone: { ...this.relayZone },
      goal: { ...this.goal },
      leftCount,
      rightCount,
      requiredPerSide: req,
      leftReady,
      rightReady,
      carrying,
      holdProgress,
      guidance,
      records: this.records,
    };
  }
}
