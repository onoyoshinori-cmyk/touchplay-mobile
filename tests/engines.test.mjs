import assert from 'node:assert/strict';
import test from 'node:test';
import { GyroMazeEngine } from '../.test-dist/games/gyro-maze/engine.js';
import { PinchOverlapEngine } from '../.test-dist/games/pinch-overlap/engine.js';
import { SwipeMatchEngine } from '../.test-dist/games/swipe-match/engine.js';
import { ThreeRingEngine } from '../.test-dist/games/three-ring/engine.js';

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

test('ThreeRingEngine together mode handles hardware touch merge inside centerRing and completes cycle', () => {
  const engine = new ThreeRingEngine(390, 620, 'together');
  engine.startCalibration();
  const homes = [pt(1, 90, 460), pt(2, 195, 400), pt(3, 300, 460)];
  engine.onPointersChange(homes, 100);
  assert.equal(engine.tick(500).sound, 'ready');

  const center = engine.getState().centerRing;
  assert.ok(center.radius >= 95);

  // Move all 3 fingers close into centerRing, then simulate OS merging 2 fingers into 1 pointer
  engine.onPointersChange([pt(1, center.x - 18, center.y), pt(2, center.x, center.y - 10), pt(3, center.x + 18, center.y)], 700);
  engine.onPointersChange([pt(1, center.x, center.y)], 740);
  assert.equal(engine.getState().phase, 'playing');

  engine.tick(740);
  const inDone = engine.tick(880);
  assert.equal(inDone.sound, 'grab');
  assert.equal(engine.getState().subStep, 'out');

  // Spread fingers back out to 3 homes -> cycle clears
  engine.onPointersChange(homes, 1000);
  engine.tick(1000);
  const outDone = engine.tick(1150);
  assert.equal(outDone.sound, 'score');
  assert.equal(engine.getState().metrics.cyclesCompleted, 1);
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
