import assert from 'node:assert/strict';
import test from 'node:test';
import { GyroMazeEngine } from '../.test-dist/games/gyro-maze/engine.js';
import { PinchOverlapEngine } from '../.test-dist/games/pinch-overlap/engine.js';
import { SwipeMatchEngine } from '../.test-dist/games/swipe-match/engine.js';
import { ThreeRingEngine } from '../.test-dist/games/three-ring/engine.js';
import { TwoHandGoalEngine } from '../.test-dist/games/two-hand/engine.js';

function pt(id, x, y) {
  return { id, x, y, startX: x, startY: y, downAtMs: 0, pointerType: 'touch' };
}

test('SwipeMatchEngine completes 5 rounds and records factual stats', () => {
  const engine = new SwipeMatchEngine(360, 560, 'gentle', 'right');
  engine.start(100);

  for (let round = 1; round <= 5; round++) {
    const st = engine.getState();
    assert.equal(st.round, round);
    const down = engine.onPointerDown(1, st.ball.x, st.ball.y, round * 1000);
    assert.equal(down.sound, 'grab');

    engine.onPointerMove(1, st.target.x, st.target.y, round * 1000 + 200);
    const up = engine.onPointerUp(1, round * 1000 + 250);
    assert.equal(up.roundCleared, true);
    if (round < 5) {
      assert.equal(up.allCleared, false);
      assert.equal(up.sound, 'score');
    } else {
      assert.equal(up.allCleared, true);
      assert.equal(up.sound, 'complete');
    }
  }

  const final = engine.getState();
  assert.equal(final.phase, 'complete');
  assert.equal(final.records.length, 5);
});

test('PinchOverlapEngine succeeds at targetSpanPx before touch merge and displays overlap', () => {
  const engine = new PinchOverlapEngine(360, 560, 'normal', 'pull');
  engine.setTargetSpanPx(100);
  engine.start(0);

  const st0 = engine.getState();
  const grab = engine.onPointersChange(
    [pt(1, st0.ballAnchor.x, st0.ballAnchor.y), pt(2, st0.ringAnchor.x, st0.ringAnchor.y)],
    100,
  );
  assert.equal(grab.sound, 'grab');

  const midX = (st0.ballAnchor.x + st0.ringAnchor.x) / 2;
  const midY = (st0.ballAnchor.y + st0.ringAnchor.y) / 2;
  engine.onPointersChange([pt(1, midX - 49, midY), pt(2, midX + 49, midY)], 300);

  const midState = engine.getState();
  assert.equal(midState.progress, 1);
  assert.ok(Math.hypot(midState.displayBall.x - midState.displayRing.x, midState.displayBall.y - midState.displayRing.y) < 1);

  const cleared = engine.tick(550);
  assert.equal(cleared.roundCleared, true);
  assert.equal(cleared.sound, 'score');
});

test('ThreeRingEngine calibrates dynamic 3-finger homes, pauses on lift, and resumes without losing progress', () => {
  const engine = new ThreeRingEngine(360, 560, 'one-by-one');
  engine.startCalibration();

  const homes = [pt(1, 95, 410), pt(2, 180, 355), pt(3, 270, 415)];
  engine.onPointersChange(homes, 100);
  const ready = engine.tick(480);
  assert.equal(ready.sound, 'ready');
  assert.equal(engine.getState().phase, 'playing');

  engine.onPointersChange([homes[1], homes[2]], 600);
  assert.equal(engine.getState().phase, 'paused_lift');
  assert.equal(engine.getState().metrics.liftPauseCount, 1);

  engine.onPointersChange(homes, 700);
  assert.equal(engine.getState().phase, 'playing');

  const center = engine.getState().centerRing;
  engine.onPointersChange([pt(1, center.x, center.y), homes[1], homes[2]], 800);
  engine.tick(800);
  const inStep = engine.tick(1000);
  assert.equal(inStep.sound, 'grab');
  assert.equal(engine.getState().subStep, 'out');

  engine.onPointersChange(homes, 1100);
  engine.tick(1100);
  const outStep = engine.tick(1300);
  assert.equal(outStep.sound, 'score');
  assert.equal(engine.getState().activeSlotIndex, 1);
  assert.equal(engine.getState().metrics.anchorHeldCount, 1);
});

test('ThreeRingEngine together mode places random non-edge goal after 3 fingers settle and moves per stage', () => {
  let seed = 1;
  const detRng = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const engine = new ThreeRingEngine(390, 620, 'together', detRng);
  engine.startCalibration();
  const homes = [pt(1, 90, 460), pt(2, 195, 400), pt(3, 300, 460)];
  engine.onPointersChange(homes, 100);
  assert.equal(engine.tick(500).sound, 'ready');

  const center = engine.getState().centerRing;
  assert.ok(center.radius <= 60);
  // Ensure goal stays well away from edges
  assert.ok(center.x >= 95 && center.x <= 390 - 95);
  assert.ok(center.y >= 100 && center.y <= 620 - 100);
  // Ensure goal doesn't overlap home positions
  for (const h of homes) {
    assert.ok(Math.hypot(center.x - h.x, center.y - h.y) >= center.radius + 50);
  }

  // Move fingers into pull range around the spawned goal (still no touch-merge!)
  const ringDist = center.radius + 35;
  engine.onPointersChange(
    [
      pt(1, center.x - ringDist * 0.75, center.y + ringDist * 0.65),
      pt(2, center.x, center.y + ringDist),
      pt(3, center.x + ringDist * 0.75, center.y + ringDist * 0.65),
    ],
    700,
  );
  const mid = engine.getState();
  assert.equal(mid.phase, 'playing');
  assert.ok(mid.slots.every((s) => s.inCenter));

  engine.tick(700);
  const inDone = engine.tick(840);
  assert.equal(inDone.sound, 'grab');
  assert.equal(engine.getState().subStep, 'out');

  // Spread fingers back out to 3 homes -> cycle clears and green goal moves to a new random position!
  engine.onPointersChange(homes, 1000);
  engine.tick(1000);
  const outDone = engine.tick(1150);
  assert.equal(outDone.sound, 'score');
  assert.equal(engine.getState().metrics.cyclesCompleted, 1);

  const stage2Goal = engine.getState().centerRing;
  assert.ok(Math.hypot(stage2Goal.x - center.x, stage2Goal.y - center.y) >= 60);
  assert.ok(stage2Goal.x >= 95 && stage2Goal.x <= 390 - 95);
  assert.ok(stage2Goal.y >= 100 && stage2Goal.y <= 620 - 100);
});

test('ThreeRingEngine together mode still handles hardware touch merge fallback', () => {
  const engine = new ThreeRingEngine(390, 620, 'together');
  engine.startCalibration();
  const homes = [pt(1, 90, 460), pt(2, 195, 400), pt(3, 300, 460)];
  engine.onPointersChange(homes, 100);
  assert.equal(engine.tick(500).sound, 'ready');

  const center = engine.getState().centerRing;
  engine.onPointersChange(
    [pt(1, center.x - 18, center.y), pt(2, center.x, center.y - 10), pt(3, center.x + 18, center.y)],
    700,
  );
  engine.onPointersChange([pt(1, center.x, center.y)], 740);
  assert.equal(engine.getState().phase, 'playing');

  engine.tick(740);
  assert.equal(engine.tick(880).sound, 'grab');
  engine.onPointersChange(homes, 1000);
  engine.tick(1000);
  assert.equal(engine.tick(1150).sound, 'score');
});

test('ThreeRingEngine twist mode ignores pure translation and detects 3-finger rotation', () => {
  const engine = new ThreeRingEngine(390, 620, 'twist');
  engine.startCalibration();
  const cx = 195;
  const cy = 400;
  const r = 70;
  const atAngle = (deg) => {
    const a1 = ((deg - 150) * Math.PI) / 180;
    const a2 = ((deg - 90) * Math.PI) / 180;
    const a3 = ((deg - 30) * Math.PI) / 180;
    return [
      pt(1, cx + Math.cos(a1) * r, cy + Math.sin(a1) * r),
      pt(2, cx + Math.cos(a2) * r, cy + Math.sin(a2) * r),
      pt(3, cx + Math.cos(a3) * r, cy + Math.sin(a3) * r),
    ];
  };
  engine.onPointersChange(atAngle(0), 100);
  assert.equal(engine.tick(500).sound, 'ready');

  // Pure translation (slide without twisting) -> ~0 degrees
  const translated = atAngle(0).map((p) => pt(p.id, p.x + 30, p.y - 25));
  engine.onPointersChange(translated, 600);
  assert.ok(Math.abs(engine.getState().twist.currentDeg) <= 2);

  // Rotate clockwise in steps to reach target (+65 deg)
  engine.onPointersChange(atAngle(25), 700);
  engine.onPointersChange(atAngle(50), 750);
  engine.onPointersChange(atAngle(65), 800);
  assert.equal(engine.getState().twist.inGoal, true);
  engine.tick(800);
  const stage1Done = engine.tick(950);
  assert.equal(stage1Done.sound, 'score');
  assert.equal(engine.getState().metrics.cyclesCompleted, 1);
  // Stage 2 target switches to counter-clockwise (-65 deg)
  assert.equal(engine.getState().twist.targetDeg, -65);
});

test('GyroMazeEngine handles gentle trap cushioning vs challenge bounds', () => {
  const gentle = new GyroMazeEngine(340, 460, 'gentle');
  gentle.start();
  const s1 = gentle.getState();
  for (let i = 0; i < 40; i++) {
    gentle.step(16, 0.7, -0.7, i * 16);
  }
  const s2 = gentle.getState();
  assert.notEqual(s2.ball.x, s1.ball.x);
  assert.equal(s2.respawnCount, 0);

  const challenge = new GyroMazeEngine(340, 460, 'challenge');
  challenge.start();
  const st1 = challenge.getState();
  for (let i = 0; i < 60; i++) {
    challenge.step(20, -1, 1, i * 20);
  }
  const bounded = challenge.getState();
  assert.ok(bounded.ball.x >= bounded.ball.r + 8);
  assert.ok(bounded.ball.y <= 460 - bounded.ball.r - 8);
  assert.equal(st1.totalStages, 3);
});

test('TwoHandGoalEngine supports basic thumbs mode, 4-finger mode, and sequential relay mode', () => {
  // Basic: 2 thumbs (1 left + 1 right)
  const thumbs = new TwoHandGoalEngine(360, 540, 'thumbs', 'right');
  thumbs.start(0);
  const t0 = thumbs.getState();
  assert.equal(t0.requiredPerSide, 1);
  // Single thumb should NOT carry
  thumbs.onPointersChange([pt(1, t0.ball.x - 60, t0.ball.y)], 50);
  assert.equal(thumbs.getState().carrying, false);
  // Both thumbs grab
  const tGrab = thumbs.onPointersChange([pt(1, t0.ball.x - 60, t0.ball.y), pt(2, t0.ball.x + 60, t0.ball.y)], 100);
  assert.equal(tGrab.sound, 'grab');
  assert.equal(thumbs.getState().carrying, true);
  thumbs.onPointersChange([pt(1, t0.goal.x - 40, t0.goal.y), pt(2, t0.goal.x + 40, t0.goal.y)], 250);
  thumbs.tick(250);
  assert.equal(thumbs.tick(420).roundCleared, true);

  // Advanced 1: four-fingers (2 left + 2 right)
  const sim = new TwoHandGoalEngine(360, 540, 'four-fingers', 'right');
  sim.start(0);
  const s0 = sim.getState();
  assert.equal(s0.requiredPerSide, 2);
  const grab = sim.onPointersChange(
    [
      pt(1, s0.ball.x - 60, s0.ball.y - 14),
      pt(2, s0.ball.x - 60, s0.ball.y + 14),
      pt(3, s0.ball.x + 60, s0.ball.y - 14),
      pt(4, s0.ball.x + 60, s0.ball.y + 14),
    ],
    100,
  );
  assert.equal(grab.sound, 'grab');
  assert.equal(sim.getState().carrying, true);

  sim.onPointersChange(
    [
      pt(1, s0.goal.x - 40, s0.goal.y),
      pt(2, s0.goal.x - 40, s0.goal.y + 20),
      pt(3, s0.goal.x + 40, s0.goal.y),
      pt(4, s0.goal.x + 40, s0.goal.y - 20),
    ],
    300,
  );
  sim.tick(300);
  const cleared = sim.tick(460);
  assert.equal(cleared.roundCleared, true);
  assert.equal(cleared.sound, 'score');

  // Advanced 2: relay mode
  const relay = new TwoHandGoalEngine(360, 540, 'relay', 'right');
  relay.start(0);
  const r0 = relay.getState();
  assert.equal(relay.onPointersChange([pt(1, r0.ball.x - 10, r0.ball.y), pt(2, r0.ball.x + 10, r0.ball.y)], 100).sound, 'grab');
  relay.onPointersChange([pt(1, r0.relayZone.x - 10, r0.relayZone.y), pt(2, r0.relayZone.x + 10, r0.relayZone.y)], 200);
  relay.tick(200);
  assert.equal(relay.tick(360).sound, 'ready');
  relay.onPointersChange([], 400);
  const r1 = relay.getState();
  relay.onPointersChange([pt(3, r1.ball.x - 10, r1.ball.y), pt(4, r1.ball.x + 10, r1.ball.y)], 500);
  relay.onPointersChange([pt(3, r1.goal.x - 10, r1.goal.y), pt(4, r1.goal.x + 10, r1.goal.y)], 600);
  relay.tick(600);
  assert.equal(relay.tick(760).roundCleared, true);
});
