import { GyroSensor } from '../../core/gyro-sensor.ts';
import { TouchTracker } from '../../core/touch-tracker.ts';
import type { GameMountContext, GameViewController } from '../swipe-match/view.ts';
import { GyroMazeEngine } from './engine.ts';

function setupCanvas(canvas: HTMLCanvasElement, host: HTMLElement) {
  const rect = host.getBoundingClientRect();
  const w = Math.max(220, rect.width);
  const h = Math.max(240, rect.height);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.round(w * dpr);
  const ch = Math.round(h * dpr);
  if (canvas.width !== cw || canvas.height !== ch) {
    canvas.width = cw;
    canvas.height = ch;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w, h, ctx };
}

export function mountGyroMaze(ctxArg: GameMountContext): GameViewController {
  const { stageHost, audio, onCelebrate, onExit } = ctxArg;

  stageHost.innerHTML = `
    <div class="game-layout">
      <div class="game-status-bar">
        <span class="pill" data-role="progress">1 / 3 ステージ</span>
        <span class="status-hint" data-role="hint">両手でスマホを支えて 穴にいれよう</span>
      </div>
      <div class="verify-toolbar">
        <span class="sensor-badge" data-role="sensor-badge">センサー待機中</span>
        <button type="button" class="mini-btn" data-action="rezero" disabled>いまの向きを平らにする</button>
      </div>
      <div class="canvas-stage" data-role="canvas-wrap">
        <canvas class="play-canvas" data-role="canvas"></canvas>
        <div class="stage-overlay" data-role="overlay">
          <div class="overlay-card">
            <span class="verify-tag">実機検証版</span>
            <h3>かたむけて ボールを穴へ</h3>
            <p>センサー許可のあと、「遊びやすい向き」で少し止まるとそこを基準（0°）にしてスタートします。</p>
            <p class="note-sub">※HTTPS以外やPCでは、画面をドラッグして傾きを模擬操作できます。</p>
            <button type="button" class="primary-btn" data-action="start-sensor">センサーを許可してはじめる</button>
            <button type="button" class="ghost-btn" data-action="start-touch-sim" style="margin-top:8px">ドラッグ模擬でためす</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const canvasWrap = stageHost.querySelector<HTMLElement>('[data-role="canvas-wrap"]')!;
  const canvas = stageHost.querySelector<HTMLCanvasElement>('[data-role="canvas"]')!;
  const overlay = stageHost.querySelector<HTMLElement>('[data-role="overlay"]')!;
  const progressEl = stageHost.querySelector<HTMLElement>('[data-role="progress"]')!;
  const hintEl = stageHost.querySelector<HTMLElement>('[data-role="hint"]')!;
  const sensorBadge = stageHost.querySelector<HTMLElement>('[data-role="sensor-badge"]')!;
  const rezeroBtn = stageHost.querySelector<HTMLButtonElement>('[data-action="rezero"]')!;

  const rect = canvasWrap.getBoundingClientRect();
  const engine = new GyroMazeEngine(rect.width || 340, rect.height || 440, ctxArg.settings.difficulty);
  const gyro = new GyroSensor();

  let tiltX = 0;
  let tiltY = 0;
  let useTouchSim = false;
  let simOrigin: { x: number; y: number } | null = null;
  let rafId = 0;
  let lastNow = performance.now();

  const unsubscribeGyro = gyro.subscribe((reading) => {
    if (!useTouchSim) {
      tiltX = reading.tiltX;
      tiltY = reading.tiltY;
    }
  });

  const tracker = new TouchTracker(canvas, (snap) => {
    if (!useTouchSim) return;
    const p = snap.points[0];
    if (!p) {
      simOrigin = null;
      tiltX = 0;
      tiltY = 0;
      return;
    }
    if (!simOrigin) simOrigin = { x: p.x, y: p.y };
    tiltX = Math.max(-1, Math.min(1, (p.x - simOrigin.x) / 90));
    tiltY = Math.max(-1, Math.min(1, (p.y - simOrigin.y) / 90));
  }, 0);

  const showComplete = () => {
    const st = engine.getState();
    overlay.hidden = false;
    overlay.innerHTML = `
      <div class="overlay-card">
        <div class="celebrate-badge">🎉 3ステージ クリア！</div>
        <h3>バランスよく 運べたね</h3>
        <p class="result-meta">
          タイム: ${(st.elapsedMs / 1000).toFixed(1)}秒 /
          かべ接触: ${st.wallHitCount}回 /
          やり直し: ${st.respawnCount}回
        </p>
        <div class="overlay-actions">
          <button type="button" class="primary-btn" data-action="restart">もういちど</button>
          <button type="button" class="ghost-btn" data-action="home">ほかのあそび</button>
        </div>
      </div>
    `;
  };

  const beginWithSensor = async () => {
    const permission = gyro.requestPermission();
    void audio.unlock();
    const perm = await permission;
    if (perm !== 'granted') {
      useTouchSim = true;
      sensorBadge.textContent = 'ドラッグ模擬モード（HTTP/非対応端末）';
      rezeroBtn.disabled = true;
      overlay.hidden = true;
      engine.start();
      audio.play('go');
      return;
    }

    // 2-stage flow: show "hold still" overlay while waiting for stable reading
    useTouchSim = false;
    engine.setPhase('calibrating');
    overlay.hidden = false;
    overlay.innerHTML = `
      <div class="overlay-card">
        <h3>遊びやすい向きで じっと持ってね</h3>
        <p>傾きが安定したら、いまの向きを「平ら（0°）」としてスタートします…</p>
      </div>
    `;
    const ok = await gyro.waitForStableZero(2500);
    if (!ok) {
      useTouchSim = true;
      sensorBadge.textContent = 'センサー未受信 → ドラッグ模擬モード';
      rezeroBtn.disabled = true;
    } else {
      sensorBadge.textContent = 'ジャイロ動作中';
      rezeroBtn.disabled = false;
    }
    overlay.hidden = true;
    engine.start();
    audio.play('go');
  };

  rezeroBtn.addEventListener('click', () => {
    if (gyro.recalibrateNow()) {
      tiltX = 0;
      tiltY = 0;
      audio.play('ready');
    }
  });

  overlay.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'start-sensor') {
      await beginWithSensor();
    } else if (btn.dataset.action === 'start-touch-sim' || btn.dataset.action === 'restart') {
      await audio.unlock();
      if (btn.dataset.action === 'start-touch-sim') {
        useTouchSim = true;
        sensorBadge.textContent = 'ドラッグ模擬モード';
        rezeroBtn.disabled = true;
      }
      overlay.hidden = true;
      engine.start();
      audio.play('go');
    } else if (btn.dataset.action === 'home') {
      onExit();
    }
  });

  const ro = new ResizeObserver(() => {
    const { w, h } = setupCanvas(canvas, canvasWrap);
    engine.resize(w, h);
  });
  ro.observe(canvasWrap);

  const render = (now: number) => {
    const dt = now - lastNow;
    lastNow = now;

    const res = engine.step(dt, tiltX, tiltY, now);
    if (res.sound) audio.play(res.sound);
    if (res.allCleared) {
      onCelebrate();
      showComplete();
    }

    const { w, h, ctx } = setupCanvas(canvas, canvasWrap);
    const st = engine.getState();
    progressEl.textContent = st.phase === 'complete' ? '3 / 3 クリア！' : `${st.stageIndex + 1} / ${st.totalStages} (${st.stageName})`;
    hintEl.textContent = useTouchSim
      ? '画面をなぞった向きに ボールが転がります'
      : 'ゆっくり かたむけて 穴のふちで止めるように入ろう';

    ctx.clearRect(0, 0, w, h);

    // Outer board frame
    ctx.save();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.restore();

    // Traps
    for (const trap of st.traps) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(trap.x, trap.y, trap.r, 0, Math.PI * 2);
      ctx.fillStyle = trap.active ? '#1e293b' : 'rgba(251, 146, 60, 0.32)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = trap.active ? '#ef4444' : '#f97316';
      ctx.stroke();
      ctx.restore();
    }

    // Walls
    for (const wall of st.walls) {
      ctx.save();
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.roundRect(wall.x, wall.y, wall.w, wall.h, 8);
      ctx.fill();
      ctx.restore();
    }

    // Goal hole
    ctx.save();
    ctx.beginPath();
    ctx.arc(st.goal.x, st.goal.y, st.goal.r, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#22c55e';
    ctx.stroke();
    ctx.restore();

    // Ball
    ctx.save();
    ctx.beginPath();
    ctx.arc(st.ball.x, st.ball.y, st.ball.r, 0, Math.PI * 2);
    ctx.fillStyle = '#f59e0b';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();

    // Tilt bubble indicator in top-right corner
    const indX = w - 42;
    const indY = 42;
    ctx.save();
    ctx.beginPath();
    ctx.arc(indX, indY, 22, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(indX + tiltX * 14, indY + tiltY * 14, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#3b82f6';
    ctx.fill();
    ctx.restore();

    rafId = requestAnimationFrame(render);
  };

  rafId = requestAnimationFrame(render);

  return {
    onSettingsChange(next) {
      engine.setDifficulty(next.difficulty);
    },
    destroy() {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      unsubscribeGyro();
      gyro.stopListening();
      tracker.destroy();
    },
  };
}
