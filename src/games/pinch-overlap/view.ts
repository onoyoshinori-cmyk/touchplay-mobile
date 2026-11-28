import { TouchTracker } from '../../core/touch-tracker.ts';
import type { GameMountContext, GameViewController } from '../swipe-match/view.ts';
import { PinchOverlapEngine, type PinchMode } from './engine.ts';

function setupCanvas(canvas: HTMLCanvasElement, host: HTMLElement) {
  const rect = host.getBoundingClientRect();
  const w = Math.max(240, rect.width);
  const h = Math.max(280, rect.height);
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

export function mountPinchOverlap(ctxArg: GameMountContext): GameViewController {
  const { stageHost, audio, onCelebrate, onExit } = ctxArg;

  stageHost.innerHTML = `
    <div class="game-layout">
      <div class="game-status-bar">
        <span class="pill" data-role="progress">1 / 5 もん</span>
        <span class="status-hint" data-role="hint">2本のゆびで つまんでみよう</span>
      </div>
      <div class="verify-toolbar">
        <div class="segmented" role="group" aria-label="ピンチの遊び方">
          <button type="button" class="seg-btn active" data-mode="pull">引き寄せ重ね</button>
          <button type="button" class="seg-btn" data-mode="resize">大きさ合わせ</button>
        </div>
        <label class="inline-slider">
          <span>目標ゆび間隔: <strong data-role="span-val">115</strong>px</span>
          <input type="range" min="65" max="155" step="5" value="115" data-role="span-slider" />
        </label>
      </div>
      <div class="canvas-stage" data-role="canvas-wrap">
        <canvas class="play-canvas" data-role="canvas"></canvas>
        <div class="stage-overlay" data-role="overlay">
          <div class="overlay-card">
            <span class="verify-tag">実機検証版</span>
            <h3>〇と●を かさねる（ピンチング）</h3>
            <p>指どうしが近すぎて1点にまとまる前に成功するよう、目標の間隔まで縮めると画面上で●と〇が重なります。</p>
            <button type="button" class="primary-btn" data-action="start">はじめる</button>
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
  const spanSlider = stageHost.querySelector<HTMLInputElement>('[data-role="span-slider"]')!;
  const spanVal = stageHost.querySelector<HTMLElement>('[data-role="span-val"]')!;
  const modeBtns = stageHost.querySelectorAll<HTMLButtonElement>('[data-mode]');

  const rect = canvasWrap.getBoundingClientRect();
  const engine = new PinchOverlapEngine(rect.width || 360, rect.height || 460, ctxArg.settings.difficulty, 'pull');
  spanSlider.value = String(engine.getTargetSpanPx());
  spanVal.textContent = String(engine.getTargetSpanPx());

  let rafId = 0;

  const showComplete = () => {
    const st = engine.getState();
    const avgMs = Math.round(st.records.reduce((a, r) => a + r.durationMs, 0) / Math.max(1, st.records.length));
    overlay.hidden = false;
    overlay.innerHTML = `
      <div class="overlay-card">
        <div class="celebrate-badge">🎉 5もん クリア！</div>
        <h3>ぴんち で かさなったね</h3>
        <p class="result-meta">目標間隔: ${st.targetSpanPx}px / 平均時間: ${(avgMs / 1000).toFixed(1)}秒</p>
        <div class="overlay-actions">
          <button type="button" class="primary-btn" data-action="restart">もういちど</button>
          <button type="button" class="ghost-btn" data-action="home">ほかのあそび</button>
        </div>
      </div>
    `;
  };

  const handleStep = (res: ReturnType<PinchOverlapEngine['tick']>) => {
    if (res.sound) audio.play(res.sound);
    if (res.allCleared) {
      onCelebrate();
      showComplete();
    }
  };

  const tracker = new TouchTracker(canvas, (snap) => {
    void audio.unlock();
    handleStep(engine.onPointersChange(snap.points, snap.atMs));
  });

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as PinchMode;
      modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      engine.setMode(mode, performance.now());
      audio.play('tap');
    });
  });

  spanSlider.addEventListener('input', () => {
    const val = Number(spanSlider.value);
    engine.setTargetSpanPx(val);
    spanVal.textContent = String(val);
  });

  overlay.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'start' || btn.dataset.action === 'restart') {
      await audio.unlock();
      audio.play('go');
      overlay.hidden = true;
      engine.start(performance.now());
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
    handleStep(engine.tick(now));
    const { w, h, ctx } = setupCanvas(canvas, canvasWrap);
    const st = engine.getState();
    const pts = tracker.getPoints();

    progressEl.textContent = st.phase === 'complete' ? '5 / 5 クリア！' : `${st.round} / ${st.totalRounds} もん`;
    const spanText = st.currentSpanPx !== null ? `（間隔 ${st.currentSpanPx}px / 目標 ${st.targetSpanPx}px）` : '';
    hintEl.textContent = `${st.guidance} ${spanText}`;

    ctx.clearRect(0, 0, w, h);

    if (st.mode === 'pull') {
      // Guide path between start anchors
      ctx.save();
      ctx.setLineDash([6, 8]);
      ctx.strokeStyle = 'rgba(59, 130, 246, 0.25)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(st.ballAnchor.x, st.ballAnchor.y);
      ctx.lineTo(st.ringAnchor.x, st.ringAnchor.y);
      ctx.stroke();
      ctx.restore();

      // Finger touch anchor hints (subtle faded pads)
      for (const anchor of [st.ballAnchor, st.ringAnchor]) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(anchor.x, anchor.y, anchor.radius + 14, 0, Math.PI * 2);
        ctx.strokeStyle = st.engaged ? 'rgba(34, 197, 94, 0.25)' : 'rgba(100, 116, 139, 0.25)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
    }

    // Target 〇
    ctx.save();
    ctx.beginPath();
    ctx.arc(st.displayRing.x, st.displayRing.y, st.displayRing.radius, 0, Math.PI * 2);
    ctx.fillStyle = st.progress >= 1 ? 'rgba(34, 197, 94, 0.16)' : 'rgba(14, 165, 233, 0.08)';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.setLineDash([9, 6]);
    ctx.strokeStyle = st.progress >= 1 ? '#16a34a' : '#0284c7';
    ctx.stroke();
    ctx.restore();

    // Moving / Resizing ●
    ctx.save();
    ctx.beginPath();
    ctx.arc(st.displayBall.x, st.displayBall.y, st.displayBall.radius, 0, Math.PI * 2);
    ctx.fillStyle = st.progress >= 1 ? '#22c55e' : '#3b82f6';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();

    // Hold progress arc
    if (st.holdProgress > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(
        st.displayRing.x,
        st.displayRing.y,
        st.displayRing.radius + 11,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * st.holdProgress,
      );
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();
    }

    // Active finger rings (always visible even under fingers)
    for (const p of pts) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(p.x, p.y, 32, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(249, 115, 22, 0.75)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.restore();
    }

    rafId = requestAnimationFrame(render);
  };

  rafId = requestAnimationFrame(render);

  return {
    onSettingsChange(next) {
      engine.setDifficulty(next.difficulty);
      spanSlider.value = String(engine.getTargetSpanPx());
      spanVal.textContent = String(engine.getTargetSpanPx());
    },
    destroy() {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      tracker.destroy();
    },
  };
}
