import type { Difficulty } from '../../core/settings.ts';

export interface RectNorm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TrapNorm {
  x: number;
  y: number;
  r: number;
}

export interface MazeStage {
  name: string;
  start: { x: number; y: number };
  goal: { x: number; y: number; r: number };
  walls: readonly RectNorm[];
  traps: readonly TrapNorm[];
}

export interface GyroMazeState {
  phase: 'idle' | 'permission' | 'calibrating' | 'playing' | 'complete';
  stageIndex: number;
  totalStages: number;
  stageName: string;
  ball: { x: number; y: number; vx: number; vy: number; r: number };
  goal: { x: number; y: number; r: number };
  walls: readonly { x: number; y: number; w: number; h: number }[];
  traps: readonly { x: number; y: number; r: number; active: boolean }[];
  wallHitCount: number;
  respawnCount: number;
  maxTiltSeen: number;
  elapsedMs: number;
}

export interface GyroStepResult {
  sound?: 'bump' | 'score' | 'complete';
  stageCleared?: boolean;
  allCleared?: boolean;
  respawned?: boolean;
}

const STAGES: readonly MazeStage[] = [
  {
    name: 'ステージ1：まっすぐ まわりみち',
    start: { x: 0.2, y: 0.8 },
    goal: { x: 0.8, y: 0.22, r: 0.065 },
    walls: [{ x: 0.34, y: 0.44, w: 0.34, h: 0.1 }],
    traps: [],
  },
  {
    name: 'ステージ2：Sじカーブ',
    start: { x: 0.18, y: 0.82 },
    goal: { x: 0.82, y: 0.2, r: 0.06 },
    walls: [
      { x: 0.08, y: 0.62, w: 0.56, h: 0.07 },
      { x: 0.36, y: 0.34, w: 0.56, h: 0.07 },
    ],
    traps: [{ x: 0.78, y: 0.78, r: 0.045 }],
  },
  {
    name: 'ステージ3：ふたつの ブロック',
    start: { x: 0.5, y: 0.85 },
    goal: { x: 0.5, y: 0.18, r: 0.056 },
    walls: [
      { x: 0.16, y: 0.56, w: 0.3, h: 0.07 },
      { x: 0.54, y: 0.38, w: 0.3, h: 0.07 },
    ],
    traps: [
      { x: 0.22, y: 0.26, r: 0.044 },
      { x: 0.78, y: 0.72, r: 0.044 },
    ],
  },
];

export class GyroMazeEngine {
  readonly totalStages = STAGES.length;
  private width = 340;
  private height = 460;
  private difficulty: Difficulty = 'gentle';
  private phase: GyroMazeState['phase'] = 'idle';
  private stageIndex = 0;

  private ballX = 68;
  private ballY = 368;
  private vx = 0;
  private vy = 0;
  private wallHitCount = 0;
  private respawnCount = 0;
  private maxTiltSeen = 0;
  private elapsedMs = 0;
  private lastBumpAtMs = -1000;

  constructor(width = 340, height = 460, difficulty: Difficulty = 'gentle') {
    this.width = Math.max(220, width);
    this.height = Math.max(240, height);
    this.difficulty = difficulty;
    this.resetStage(0);
  }

  setDifficulty(difficulty: Difficulty): void {
    this.difficulty = difficulty;
  }

  setPhase(phase: GyroMazeState['phase']): void {
    this.phase = phase;
  }

  resize(width: number, height: number): void {
    const oldW = this.width;
    const oldH = this.height;
    this.width = Math.max(220, width);
    this.height = Math.max(240, height);
    this.ballX = (this.ballX / oldW) * this.width;
    this.ballY = (this.ballY / oldH) * this.height;
  }

  start(): void {
    this.stageIndex = 0;
    this.wallHitCount = 0;
    this.respawnCount = 0;
    this.maxTiltSeen = 0;
    this.elapsedMs = 0;
    this.resetStage(0);
    this.phase = 'playing';
  }

  private resetStage(idx: number): void {
    this.stageIndex = idx;
    const st = STAGES[idx];
    this.ballX = st.start.x * this.width;
    this.ballY = st.start.y * this.height;
    this.vx = 0;
    this.vy = 0;
  }

  private getBallRadius(): number {
    return Math.max(12, Math.min(20, Math.min(this.width, this.height) * 0.042));
  }

  step(dtMs: number, tiltX: number, tiltY: number, nowMs = 0): GyroStepResult {
    if (this.phase !== 'playing') return {};
    const clampedDt = Math.max(1, Math.min(50, dtMs));
    this.elapsedMs += clampedDt;
    const tx = Math.max(-1, Math.min(1, tiltX));
    const ty = Math.max(-1, Math.min(1, tiltY));
    this.maxTiltSeen = Math.max(this.maxTiltSeen, Math.hypot(tx, ty));

    const accelScale = this.difficulty === 'gentle' ? 520 : this.difficulty === 'normal' ? 680 : 820;
    const damping = this.difficulty === 'gentle' ? 0.94 : 0.965;
    const maxEntrySpeed = this.difficulty === 'gentle' ? 280 : this.difficulty === 'normal' ? 220 : 175;

    const st = STAGES[this.stageIndex];
    const r = this.getBallRadius();
    const minDim = Math.min(this.width, this.height);
    const walls = st.walls.map((w) => ({
      x: w.x * this.width,
      y: w.y * this.height,
      w: w.w * this.width,
      h: w.h * this.height,
    }));
    const goal = { x: st.goal.x * this.width, y: st.goal.y * this.height, r: st.goal.r * minDim };
    const traps = st.traps.map((t) => ({ x: t.x * this.width, y: t.y * this.height, r: t.r * minDim }));

    const subSteps = Math.max(1, Math.ceil(clampedDt / 8));
    const subSec = clampedDt / 1000 / subSteps;
    let bumped = false;

    for (let i = 0; i < subSteps; i++) {
      this.vx += tx * accelScale * subSec;
      this.vy += ty * accelScale * subSec;
      this.vx *= Math.pow(damping, subSec * 60);
      this.vy *= Math.pow(damping, subSec * 60);

      this.ballX += this.vx * subSec;
      this.ballY += this.vy * subSec;

      // Outer bounds collision.
      const pad = 8;
      if (this.ballX - r < pad) {
        this.ballX = pad + r;
        if (this.vx < -40) bumped = true;
        this.vx = Math.abs(this.vx) * 0.35;
      } else if (this.ballX + r > this.width - pad) {
        this.ballX = this.width - pad - r;
        if (this.vx > 40) bumped = true;
        this.vx = -Math.abs(this.vx) * 0.35;
      }
      if (this.ballY - r < pad) {
        this.ballY = pad + r;
        if (this.vy < -40) bumped = true;
        this.vy = Math.abs(this.vy) * 0.35;
      } else if (this.ballY + r > this.height - pad) {
        this.ballY = this.height - pad - r;
        if (this.vy > 40) bumped = true;
        this.vy = -Math.abs(this.vy) * 0.35;
      }

      // Inner walls AABB collision.
      for (const wall of walls) {
        const closestX = Math.max(wall.x, Math.min(this.ballX, wall.x + wall.w));
        const closestY = Math.max(wall.y, Math.min(this.ballY, wall.y + wall.h));
        const dx = this.ballX - closestX;
        const dy = this.ballY - closestY;
        const dist = Math.hypot(dx, dy);
        if (dist < r) {
          if (dist > 0.001) {
            const nx = dx / dist;
            const ny = dy / dist;
            this.ballX = closestX + nx * r;
            this.ballY = closestY + ny * r;
            const vn = this.vx * nx + this.vy * ny;
            if (vn < 0) {
              if (vn < -45) bumped = true;
              this.vx -= 1.35 * vn * nx;
              this.vy -= 1.35 * vn * ny;
            }
          } else {
            this.ballY = wall.y - r;
            this.vy = -Math.abs(this.vy) * 0.35;
          }
        }
      }

      // Traps: in gentle mode act as soft round bumpers; in normal/challenge respawn at start.
      for (const trap of traps) {
        const dx = this.ballX - trap.x;
        const dy = this.ballY - trap.y;
        const dist = Math.hypot(dx, dy);
        if (this.difficulty === 'gentle') {
          const minDist = trap.r + r;
          if (dist < minDist && dist > 0.001) {
            const nx = dx / dist;
            const ny = dy / dist;
            this.ballX = trap.x + nx * minDist;
            this.ballY = trap.y + ny * minDist;
            const vn = this.vx * nx + this.vy * ny;
            if (vn < 0) {
              this.vx -= 1.4 * vn * nx;
              this.vy -= 1.4 * vn * ny;
            }
          }
        } else if (dist < trap.r * 0.85) {
          this.respawnCount += 1;
          this.resetStage(this.stageIndex);
          return { sound: 'bump', respawned: true };
        }
      }

      // Goal hole check.
      const distGoal = Math.hypot(this.ballX - goal.x, this.ballY - goal.y);
      const speed = Math.hypot(this.vx, this.vy);
      if (distGoal <= Math.max(8, goal.r * 0.72) && speed <= maxEntrySpeed) {
        if (this.stageIndex + 1 >= this.totalStages) {
          this.phase = 'complete';
          return { sound: 'complete', stageCleared: true, allCleared: true };
        }
        this.resetStage(this.stageIndex + 1);
        return { sound: 'score', stageCleared: true, allCleared: false };
      }
    }

    if (bumped) {
      this.wallHitCount += 1;
      if (nowMs - this.lastBumpAtMs > 220) {
        this.lastBumpAtMs = nowMs;
        return { sound: 'bump' };
      }
    }
    return {};
  }

  getState(): GyroMazeState {
    const st = STAGES[this.stageIndex];
    const minDim = Math.min(this.width, this.height);
    return {
      phase: this.phase,
      stageIndex: this.stageIndex,
      totalStages: this.totalStages,
      stageName: st.name,
      ball: { x: this.ballX, y: this.ballY, vx: this.vx, vy: this.vy, r: this.getBallRadius() },
      goal: { x: st.goal.x * this.width, y: st.goal.y * this.height, r: st.goal.r * minDim },
      walls: st.walls.map((w) => ({
        x: w.x * this.width,
        y: w.y * this.height,
        w: w.w * this.width,
        h: w.h * this.height,
      })),
      traps: st.traps.map((t) => ({
        x: t.x * this.width,
        y: t.y * this.height,
        r: t.r * minDim,
        active: this.difficulty !== 'gentle',
      })),
      wallHitCount: this.wallHitCount,
      respawnCount: this.respawnCount,
      maxTiltSeen: Number(this.maxTiltSeen.toFixed(2)),
      elapsedMs: Math.round(this.elapsedMs),
    };
  }
}
