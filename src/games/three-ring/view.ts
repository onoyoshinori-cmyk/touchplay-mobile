import { TouchTracker } from '../../core/touch-tracker.ts';
import type { GameMountContext, GameViewController } from '../swipe-match/view.ts';
import { ThreeRingEngine, type ThreeRingMode } from './engine.ts';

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

export function mountThreeRing(ctxArg: GameMountContext): GameViewController {
  const { stageHost, audio, onCelebrate, onExit } = ctxArg;

  stageHost.innerHTML = `
    <div class="game-layout">
      <div class="game-status-bar">
        <span class="pill" data-role="progress">じゅんび中</span>
        <span class="status-hint" data-role="hint">3本のゆびを おいてみよう</span>
      </div>
      <div class="verify-toolbar">
        <div class="segmented" role="group" aria-label="出し入れ・ひねりの方式">
          <button type="button" class="seg-btn active" data-mode="together">いっせい</button>
          <button type="button" class="seg-btn" data-mode="one-by-one">1本ずつ</button>
          <button type="button" class="seg-btn" data-mode="twist">ひねり</button>
        </div>
        <div class="toolbar-row" data-role="pull-sliders">
          <label class="inline-slider">
            <span>目標〇の大きさ: <strong data-role="center-val">52</strong>px</span>
            <input type="range" min="36" max="95" step="2" value="52" data-role="center-slider" />
          </label>
          <label class="inline-slider">
            <span>手前ゴール余裕: <strong data-role="reach-val">55</strong>px</span>
            <input type="range" min="0" max="95" step="5" value="55" data-role="reach-slider" />
          </label>
        </div>
        <div class="toolbar-row">
          <label class="inline-slider" data-role="anchor-slider-wrap">
            <span>待機まる許容幅: <strong data-role="anchor-val">60</strong>px</span>
            <input type="range" min="36" max="95" step="2" value="60" data-role="anchor-slider" />
          </label>
          <button type="button" class="mini-btn" data-action="recalibrate">3点おきなおす</button>
        </div>
      </div>
      <div class="canvas-stage" data-role="canvas-wrap">
        <canvas class="play-canvas" data-role="canvas"></canvas>
        <div class="stage-overlay" data-role="overlay">
          <div class="overlay-card">
            <span class="verify-tag">実機検証版</span>
            <h3>三色の●を 〇に出し入れ</h3>
            <p>最初に子どもが楽に置いた3本の位置が出発点になります。途中で指が離れても、同じ所から再開できます。</p>
            <p class="note-warn">※Android等で「3本指スクリーンショット」が反応する場合は端末設定でOFFにしてお試しください。</p>
            <button type="button" class="primary-btn" data-action="start">3本のゆびをおいてはじめる</button>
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
  const anchorSliderWrap = stageHost.querySelector<HTMLElement>('[data-role="anchor-slider-wrap"]')!;
  const pullSliders = stageHost.querySelector<HTMLElement>('[data-role="pull-sliders"]')!;
  const anchorSlider = stageHost.querySelector<HTMLInputElement>('[data-role="anchor-slider"]')!;
  const anchorVal = stageHost.querySelector<HTMLElement>('[data-role="anchor-val"]')!;
  const centerSlider = stageHost.querySelector<HTMLInputElement>('[data-role="center-slider"]')!;
  const centerVal = stageHost.querySelector<HTMLElement>('[data-role="center-val"]')!;
  const reachSlider = stageHost.querySelector<HTMLInputElement>('[data-role="reach-slider"]')!;
  const reachVal = stageHost.querySelector<HTMLElement>('[data-role="reach-val"]')!;
  const modeBtns = stageHost.querySelectorAll<HTMLButtonElement>('[data-mode]');
  const recalibBtn = stageHost.querySelector<HTMLButtonElement>('[data-action="recalibrate"]')!;

  const rect = canvasWrap.getBoundingClientRect();
  const engine = new ThreeRingEngine(rect.width || 360, rect.height || 450, 'together');
  const initialCenterR = engine.getState().centerRing.radius;
  centerSlider.value = String(Math.round(initialCenterR));
  centerVal.textContent = String(Math.round(initialCenterR));

  let rafId = 0;

  const showComplete = () => {
    const st = engine.getState();
    overlay.hidden = false;
    overlay.innerHTML = `
      <div class="overlay-card">
        <div class="celebrate-badge">🎉 3回 クリア！</div>
        <h3>3本のゆび じょうずだね</h3>
        <p class="result-meta">
          待機まる維持成功: ${st.metrics.anchorHeldCount}回 /
          枠外ズレ: ${st.metrics.anchorDriftCount}回 /
          離脱再開: ${st.metrics.liftPauseCount}回
        </p>
        <p class="note-sub">※どの指（親指・人差し指・中指）を使ったかは支援者の観察で確認してください。</p>
        <div class="overlay-actions">
          <button type="button" class="primary-btn" data-action="restart">もういちど</button>
          <button type="button" class="ghost-btn" data-action="home">ほかのあそび</button>
        </div>
      </div>
    `;
  };

  const handleStep = (res: ReturnType<ThreeRingEngine['tick']>) => {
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
      const mode = btn.dataset.mode as ThreeRingMode;
      modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      pullSliders.hidden = mode === 'twist';
      anchorSliderWrap.hidden = mode === 'twist';
      engine.setMode(mode);
      audio.play('tap');
    });
  });

  anchorSlider.addEventListener('input', () => {
    const val = Number(anchorSlider.value);
    engine.setAnchorRadiusPx(val);
    anchorVal.textContent = String(val);
  });

  centerSlider.addEventListener('input', () => {
    const val = Number(centerSlider.value);
    engine.setCenterRadiusPx(val);
    centerVal.textContent = String(val);
  });

  reachSlider.addEventListener('input', () => {
    const val = Number(reachSlider.value);
    engine.setReachMarginPx(val);
    reachVal.textContent = String(val);
  });

  recalibBtn.addEventListener('click', () => {
    overlay.hidden = true;
    engine.startCalibration();
    audio.play('tap');
  });

  overlay.addEventListener('click', async (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-action]');
    if (!btn) return;
    if (btn.dataset.action === 'start') {
      await audio.unlock();
      overlay.hidden = true;
      engine.startCalibration();
      audio.play('tap');
    } else if (btn.dataset.action === 'restart') {
      await audio.unlock();
      overlay.hidden = true;
      engine.restartWithCurrentHomes();
      audio.play('go');
    } else if (btn.dataset.action === 'home') {
      onExit();
    }
  });

  const ro = new ResizeObserver(() => {
    const { w, h } = setupCanvas(canvas, canvasWrap);
    engine.resize(w, h);
    const r = Math.round(engine.getState().centerRing.radius);
    centerSlider.value = String(r);
    centerVal.textContent = String(r);
  });
  ro.observe(canvasWrap);

  const render = (now: number) => {
    handleStep(engine.tick(now));
    const { w, h, ctx } = setupCanvas(canvas, canvasWrap);
    const st = engine.getState(now);
    const pts = tracker.getPoints();

    if (st.phase === 'calibrating') {
      progressEl.textContent = `3本おき (${st.fingerCount}/3)`;
    } else if (st.phase === 'complete') {
      progressEl.textContent = `${st.metrics.totalCycles} / ${st.metrics.totalCycles} クリア！`;
    } else {
      progressEl.textContent = `ステージ ${st.metrics.cyclesCompleted + 1} / ${st.metrics.totalCycles}`;
    }
    hintEl.textContent = st.guidance;

    ctx.clearRect(0, 0, w, h);

    if (st.phase === 'calibrating') {
      // Wait for 3 fingers to settle before spawning the random green goal!
      for (const p of pts) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(p.x, p.y, 34, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#3b82f6';
        ctx.stroke();
        if (st.calibrationProgress > 0) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, 42, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * st.calibrationProgress);
          ctx.strokeStyle = '#16a34a';
          ctx.lineWidth = 5;
          ctx.stroke();
        }
        ctx.restore();
      }
    } else if (st.mode === 'twist') {
      const { centerX, centerY, radius, currentDeg, targetDeg, inGoal } = st.twist;
      const baseAngle = -Math.PI / 2;
      const targetRad = baseAngle + (targetDeg * Math.PI) / 180;
      const curRad = baseAngle + (currentDeg * Math.PI) / 180;

      // Bottle cap / dial base
      ctx.save();
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
      ctx.fillStyle = inGoal ? 'rgba(34, 197, 94, 0.14)' : 'rgba(241, 245, 249, 0.9)';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = inGoal ? '#16a34a' : '#94a3b8';
      ctx.stroke();

      // Rotating cap ridges (12 notches)
      for (let i = 0; i < 12; i++) {
        const a = curRad + (i * Math.PI * 2) / 12;
        ctx.beginPath();
        ctx.moveTo(centerX + Math.cos(a) * (radius - 10), centerY + Math.sin(a) * (radius - 10));
        ctx.lineTo(centerX + Math.cos(a) * (radius - 2), centerY + Math.sin(a) * (radius - 2));
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 3;
        ctx.stroke();
      }

      // Green goal wedge on rim
      ctx.beginPath();
      ctx.arc(centerX, centerY, radius + 10, targetRad - 0.24, targetRad + 0.24);
      ctx.strokeStyle = '#16a34a';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.fillStyle = '#15803d';
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        'ゴール',
        centerX + Math.cos(targetRad) * (radius + 28),
        centerY + Math.sin(targetRad) * (radius + 28) + 4,
      );

      // Direction arc arrow
      ctx.beginPath();
      const ccw = targetDeg < 0;
      ctx.arc(centerX, centerY, radius * 0.56, curRad, targetRad, ccw);
      ctx.strokeStyle = 'rgba(22, 163, 74, 0.45)';
      ctx.lineWidth = 4;
      ctx.setLineDash([6, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Rotating dial needle
      ctx.beginPath();
      ctx.moveTo(centerX, centerY);
      ctx.lineTo(centerX + Math.cos(curRad) * (radius - 6), centerY + Math.sin(curRad) * (radius - 6));
      ctx.strokeStyle = inGoal ? '#16a34a' : '#2563eb';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(centerX, centerY, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.restore();

      // Colored dots for the 3 fingers
      for (const slot of st.slots) {
        ctx.save();
        if (slot.pointerId !== null) {
          ctx.beginPath();
          ctx.arc(slot.dotX, slot.dotY, 30, 0, Math.PI * 2);
          ctx.strokeStyle = inGoal ? '#16a34a' : slot.color;
          ctx.lineWidth = 3.5;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(slot.dotX, slot.dotY, 20, 0, Math.PI * 2);
        ctx.fillStyle = slot.color;
        ctx.globalAlpha = slot.pointerId !== null ? 1 : 0.45;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.restore();
      }

      if (st.holdProgress > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius + 16, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * st.holdProgress);
        ctx.strokeStyle = '#16a34a';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        ctx.stroke();
        ctx.restore();
      }
    } else {
      const isReturnStep = st.phase === 'playing' && st.subStep === 'out';
      // Goal circle 〇: bright green during 'in', muted gray during 'out'
      ctx.save();
      ctx.beginPath();
      ctx.arc(st.centerRing.x, st.centerRing.y, st.centerRing.radius, 0, Math.PI * 2);
      const allInCenter = st.slots.every((s) => s.inCenter);
      if (isReturnStep) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.10)';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 3;
      } else {
        ctx.fillStyle = allInCenter ? 'rgba(34, 197, 94, 0.24)' : 'rgba(22, 163, 74, 0.08)';
        ctx.strokeStyle = allInCenter ? '#15803d' : '#16a34a';
        ctx.lineWidth = 4;
      }
      ctx.fill();
      ctx.setLineDash([10, 7]);
      ctx.stroke();
      ctx.fillStyle = isReturnStep ? '#94a3b8' : '#15803d';
      ctx.font = '700 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('ゴール', st.centerRing.x, st.centerRing.y - st.centerRing.radius - 10);
      ctx.restore();

      // Home rings + colored dots
      for (const slot of st.slots) {
        const isTargetInOneByOne = st.mode === 'one-by-one' && slot.index === st.activeSlotIndex;
        const isReturningTarget = isReturnStep && (st.mode === 'together' || isTargetInOneByOne);
        // Home tolerance circle (brightened when returning in subStep === 'out')
        ctx.save();
        if (isReturningTarget) {
          ctx.beginPath();
          ctx.arc(slot.homeX, slot.homeY, st.anchorRadiusPx + 8, 0, Math.PI * 2);
          ctx.strokeStyle = slot.inHome ? 'rgba(22, 163, 74, 0.55)' : `${slot.color}55`;
          ctx.lineWidth = 5;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(slot.homeX, slot.homeY, st.anchorRadiusPx, 0, Math.PI * 2);
        if (isReturningTarget) {
          ctx.fillStyle = slot.inHome ? 'rgba(34, 197, 94, 0.26)' : `${slot.color}30`;
          ctx.lineWidth = 4;
          ctx.setLineDash(slot.inHome ? [] : [8, 5]);
          ctx.strokeStyle = slot.inHome ? '#16a34a' : slot.color;
        } else {
          ctx.fillStyle = slot.inHome ? `${slot.color}18` : 'rgba(148, 163, 184, 0.10)';
          ctx.lineWidth = isTargetInOneByOne ? 2 : 3;
          ctx.setLineDash(isTargetInOneByOne ? [5, 5] : []);
          ctx.strokeStyle = slot.inHome ? slot.color : '#94a3b8';
        }
        ctx.fill();
        ctx.stroke();
        if (isReturningTarget) {
          ctx.fillStyle = slot.inHome ? '#15803d' : slot.color;
          ctx.font = '700 12px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('もどる', slot.homeX, slot.homeY + st.anchorRadiusPx + 18);
        }
        ctx.restore();

        // Guide line if active in one-by-one or together
        if (st.phase === 'playing' && (st.mode === 'together' || isTargetInOneByOne)) {
          const targetPt =
            st.subStep === 'in'
              ? st.mode === 'together'
                ? engine.getTargetInCenterPoint(slot.index)
                : st.centerRing
              : { x: slot.homeX, y: slot.homeY };
          ctx.save();
          ctx.setLineDash([4, 6]);
          ctx.strokeStyle = `${slot.color}55`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(slot.dotX, slot.dotY);
          ctx.lineTo(targetPt.x, targetPt.y);
          ctx.stroke();
          ctx.restore();
        }

        // Colored dot ● + outer halo + physical fingertip ring (Game-2 style reach mapping)
        const dotGoalOk =
          st.phase === 'playing' &&
          (st.subStep === 'in' ? slot.inCenter : slot.inHome) &&
          (st.mode === 'together' || isTargetInOneByOne);
        if (slot.pointerId !== null && Math.hypot(slot.fingerX - slot.dotX, slot.fingerY - slot.dotY) > 10) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(slot.fingerX, slot.fingerY, 22, 0, Math.PI * 2);
          ctx.strokeStyle = `${slot.color}66`;
          ctx.lineWidth = 2;
          ctx.setLineDash([4, 4]);
          ctx.stroke();
          ctx.restore();
        }
        ctx.save();
        if (slot.pointerId !== null || slot.mergedInCenter) {
          ctx.beginPath();
          ctx.arc(slot.dotX, slot.dotY, 30, 0, Math.PI * 2);
          ctx.strokeStyle = dotGoalOk ? '#16a34a' : slot.color;
          ctx.lineWidth = dotGoalOk || isTargetInOneByOne ? 4.5 : 2.5;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(slot.dotX, slot.dotY, 20, 0, Math.PI * 2);
        ctx.fillStyle = slot.color;
        ctx.globalAlpha = slot.pointerId !== null || slot.mergedInCenter ? 1 : 0.45;
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
        ctx.restore();
      }

      if (st.holdProgress > 0) {
        ctx.save();
        ctx.strokeStyle = '#16a34a';
        ctx.lineWidth = 6;
        ctx.lineCap = 'round';
        if (isReturnStep) {
          for (const slot of st.slots) {
            if (st.mode === 'one-by-one' && slot.index !== st.activeSlotIndex) continue;
            ctx.beginPath();
            ctx.arc(
              slot.homeX,
              slot.homeY,
              st.anchorRadiusPx + 10,
              -Math.PI / 2,
              -Math.PI / 2 + Math.PI * 2 * st.holdProgress,
            );
            ctx.stroke();
          }
        } else {
          ctx.beginPath();
          ctx.arc(
            st.centerRing.x,
            st.centerRing.y,
            st.centerRing.radius + 10,
            -Math.PI / 2,
            -Math.PI / 2 + Math.PI * 2 * st.holdProgress,
          );
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    rafId = requestAnimationFrame(render);
  };

  rafId = requestAnimationFrame(render);

  return {
    onSettingsChange() {
      // No settings override needed mid-run.
    },
    destroy() {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      tracker.destroy();
    },
  };
}
