import type { GameMountContext, GameViewController } from '../games/swipe-match/view.ts';
import { TouchTracker } from '../core/touch-tracker.ts';
import { Trial, summarize, version, type Result } from './engine.ts';
import {
  tasks,
  levels,
  sources,
  instruction,
  variant,
  type Config,
  type Task,
  type Level,
  type Source,
} from './catalog.ts';
import { fromTouch, type Sample } from './input.ts';
import { Devices } from './devices.ts';
import { draw } from './render.ts';
import './style.css';

type Run = Config & { rows: Result[]; orientation: string; stagePx: number };
const history: Run[] = [];
const seconds = (n: number) => (n / 1000).toFixed(2) + '秒';
const rounds = 5;
export function mountMotion({ stageHost, settings }: GameMountContext): GameViewController {
  stageHost.innerHTML = `
 <section class="motion">
 <div class="motion-controls">
 <label>動作<select name="task">${Object.entries(tasks)
   .map(([id, [name]]) => '<option value="' + id + '">' + id + '　' + name + '</option>')
   .join('')}</select></label>
 <label>難易度<select name="level">${levels.map((v, i) => '<option value="' + i + '">' + v + '</option>').join('')}</select></label>
 </div>
 <div class="motion-source" role="group" aria-label="入力方法"></div>
 <div class="motion-stats">
 <span>試行<b data-stat="round"></b></span><span>タイム<b data-stat="time"></b></span><span>スコア<b data-stat="score"></b></span>
 </div>
 <p class="motion-guide"></p>
 <div class="motion-field">
 <canvas aria-label="動作確認エリア"></canvas>
 <progress max="1" value="0" aria-label="達成まで"></progress>
 </div>
 <div class="motion-feedback" role="status"></div>
 <div class="motion-actions"><button class="begin"></button><button class="stop">中断</button></div>
 <p class="motion-note"></p>
 <details><summary>計測結果を比べる</summary>
 <div class="motion-log"></div>
 <p>成功数 ÷ 有効試行数 × 100。中断は別集計。履歴は再読み込みで消えます。</p>
 <button class="export">結果を保存（JSON）</button>
 </details>
 </section>`;
  const get = <T extends HTMLElement = HTMLElement>(q: string) => stageHost.querySelector<T>(q)!;
  const select = get<HTMLSelectElement>('[name=task]'),
    level = get<HTMLSelectElement>('[name=level]');
  level.selectedIndex = ['gentle', 'normal', 'challenge'].indexOf(settings.difficulty);
  const group = get('.motion-source'),
    canvas = get<HTMLCanvasElement>('canvas'),
    bar = get<HTMLProgressElement>('progress');
  const msg = get('.motion-feedback'),
    begin = get<HTMLButtonElement>('.begin'),
    stop = get<HTMLButtonElement>('.stop');
  const round = get('[data-stat=round]'),
    time = get('[data-stat=time]'),
    score = get('[data-stat=score]');
  let config: Config = { id: 'G-2', source: 'touch', level: 0 };
  let trial: Trial, devices: Devices | undefined, run: Run | undefined;
  let active = false,
    waiting = false,
    raf = 0,
    dirty = true,
    contact: Sample | undefined;
  const direct = () => config.source === 'touch' || config.source === 'four';
  const tracker = new TouchTracker(canvas, (s) => {
    if (!active || (!direct() && config.source !== 'tilt')) return;
    const input = fromTouch(s, canvas.getBoundingClientRect().width);
    contact = s.points.length && s.kind !== 'up' ? { ...input, kind: 'hold' } : undefined;
    accept(input);
  });
  function stats() {
    const r = summarize(run?.rows ?? []);
    round.textContent = Math.min(rounds, r.count + (active || !r.count || waiting ? 1 : 0)) + ' / ' + rounds;
    score.textContent = r.score === null ? '—' : r.score + '点';
    time.textContent = seconds(trial.result?.ms ?? 0);
  }
  function results() {
    const log = get('.motion-log');
    log.replaceChildren();
    for (const item of [...history].reverse()) {
      const r = summarize(item.rows);
      const article = document.createElement('article');
      const title = document.createElement('b');
      title.textContent =
        item.id + ' ' + tasks[item.id][0] + ' · ' + sources[item.source] + ' · ' + levels[item.level];
      const summary = document.createElement('div');
      summary.textContent =
        item.orientation +
        ' · ' +
        (r.score === null ? '—' : r.score + '点') +
        '　成功 ' +
        r.hits +
        '/' +
        r.count +
        '　中断 ' +
        r.cancels +
        '回';
      const detail = document.createElement('div');
      detail.textContent =
        '成功中央値 ' + (r.medianMs === null ? '—' : seconds(r.medianMs)) + '　合計 ' + seconds(r.totalMs);
      const list = document.createElement('small');
      list.textContent = item.rows
        .map((r) => (r.outcome === 'hit' ? '○' : r.outcome === 'miss' ? '×' : '中断 ') + seconds(r.ms))
        .join('　');
      article.append(title, summary, detail, list);
      log.append(article);
    }
    if (!history.length) log.textContent = 'まだ記録がありません。';
    get<HTMLButtonElement>('.export').disabled = !history.length;
  }
  function controls() {
    begin.disabled = waiting || active;
    const done = run && summarize(run.rows).count === rounds;
    begin.textContent = waiting
      ? '準備中…'
      : active
        ? '計測中'
        : done
          ? 'もう1セット'
          : run
            ? '次の試行へ'
            : direct()
              ? '計測スタート'
              : sources[config.source] + 'を使って開始';
    stop.disabled = !waiting && !active && !devices && !run;
    stop.textContent = waiting || active ? '中断' : 'リセット';
  }
  function shutdown() {
    devices?.stop();
    devices = undefined;
    waiting = false;
    contact = undefined;
    tracker.clear();
  }
  function complete() {
    const res = trial.result;
    if (!active || !res) return;
    active = false;
    contact = undefined;
    tracker.clear();
    if (!run) {
      run = {
        ...config,
        rows: [],
        orientation: innerWidth > innerHeight ? '横' : '縦',
        stagePx: canvas.clientWidth,
      };
      history.push(run);
    }
    run.rows.push({
      ...res,
      ...(config.source === 'camera' && devices
        ? { recentFps: +devices.fps.toFixed(1), lastInferenceMs: Math.round(devices.inference) }
        : {}),
    });
    const r = summarize(run.rows);
    const finished = r.count === rounds;
    shutdown();
    msg.textContent = finished
      ? '成功 ' +
        r.hits +
        '/5　中央値 ' +
        (r.medianMs === null ? '—' : seconds(r.medianMs)) +
        '　中断 ' +
        r.cancels +
        '回'
      : (res.outcome === 'cancel' ? '中断 · ' : res.outcome === 'hit' ? '成功 · ' : '未達 · ') +
        res.reason +
        '　' +
        r.hits +
        '/' +
        r.count +
        ' 成功';
    stats();
    results();
    controls();
    dirty = true;
  }
  function interrupt(reason: string) {
    if (active) {
      trial.cancel(performance.now(), reason);
      complete();
    }
    shutdown();
    controls();
    dirty = true;
  }
  function accept(input: Sample | null) {
    if (waiting) {
      if (!input) {
        msg.textContent =
          config.id === 'I-3'
            ? '顔を正面に映してください'
            : ['C-1', 'H-2', 'H-3', 'H-5'].includes(config.id)
              ? '両手を離して映してください'
              : '片手だけを映してください';
        return;
      }
      if (input.at < trial.start) return;
      launch(input.at);
    }
    if (!active) return;
    if (!input) trial.cancel(performance.now(), '認識が途切れました');
    else trial.feed(input);
    complete();
  }
  function launch(at: number) {
    waiting = false;
    active = true;
    trial = new Trial(config, at);
    stats();
    controls();
  }
  function prepare() {
    interrupt('条件変更');
    run = undefined;
    const id = select.value as Task;
    const options: readonly Source[] = tasks[id][1];
    config = {
      id,
      level: Number(level.value) as Level,
      source: options.includes(config.source) ? config.source : options[0],
    };
    group.replaceChildren();
    for (const source of options) {
      const btn = document.createElement('button');
      btn.textContent = sources[source];
      btn.setAttribute('aria-pressed', String(config.source === source));
      btn.onclick = () => {
        if (source !== config.source) {
          config.source = source;
          prepare();
        }
      };
      group.append(btn);
    }
    get('.motion-guide').textContent = instruction(config);
    get('.motion-note').textContent =
      variant(config) +
      '。1回20秒まで、全5回。' +
      (config.source === 'camera'
        ? '端末を固定。映像は端末内で処理し保存しません。'
        : config.source === 'mic'
          ? '録音・送信はしません。'
          : config.source === 'tilt'
            ? '開始時は静止してください。'
            : '');
    trial = new Trial(config, performance.now());
    dirty = true;
    msg.textContent = trial.condition;
    stats();
    controls();
  }
  begin.onclick = () => {
    if (active || waiting) return;
    if (run && summarize(run.rows).count === rounds) run = undefined;
    const at = performance.now();
    if (run && run.stagePx !== canvas.clientWidth) run = undefined;
    trial = new Trial(config, at);
    dirty = true;
    if (direct()) {
      launch(at);
      return;
    }
    waiting = true;
    controls();
    stats();
    msg.textContent =
      config.source === 'tilt' ? '静止して基準角を合わせています' : '許可・入力を確認しています';
    if (!devices) {
      devices = new Devices(config, accept, (reason) => {
        interrupt(reason);
        msg.textContent = reason;
      });
      void devices.start();
    }
  };
  stop.onclick = () => {
    if (active || waiting) {
      interrupt('手動中断');
      msg.textContent = '中断しました。再開時は新しい試行です。';
    } else prepare();
  };
  select.onchange = level.onchange = prepare;
  get('.export').onclick = () => {
    const data = history.map((r) => ({
      ...r,
      version,
      condition: new Trial(r, 0).condition,
      variant: variant(r),
      ...summarize(r.rows),
    }));
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.download = 'touchplay-motion.json';
    a.href = url;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (waiting && now - trial.start > 45000) {
      interrupt('準備を中止');
      msg.textContent = '入力を確認できません。もう一度試してください。';
    }
    if (active) {
      if (contact && direct() && contact.points.length === trial.points.length)
        trial.feed({ ...contact, at: now });
      trial.tick(now);
      complete();
      if (active) {
        time.textContent = seconds(Math.max(0, now - trial.start));
        msg.textContent =
          (trial.hint || '計測中') +
          (config.source === 'camera' && devices
            ? '　' + devices.fps.toFixed(0) + ' fps · ' + Math.round(devices.inference) + ' ms'
            : direct()
              ? '　' + (contact?.points.length ?? 0) + '点'
              : '');
      }
    }
    if (active || dirty || waiting || devices?.video) {
      bar.value = trial.progress;
      draw(canvas, trial, active ? now : trial.start + (trial.result?.ms ?? 0), devices?.video);
      dirty = false;
    }
  };
  function pause() {
    if (active || waiting || devices) {
      interrupt('画面の中断');
      msg.textContent = '停止しました。次の試行から再開できます。';
    }
  }
  const hidden = () => {
    if (document.hidden) pause();
  };
  const resize = () => {
    dirty = true;
    if (active || waiting || devices) pause();
    if (
      run &&
      (run.stagePx !== canvas.clientWidth || run.orientation !== (innerWidth > innerHeight ? '横' : '縦'))
    )
      prepare();
  };
  window.addEventListener('pagehide', pause);
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', hidden);
  prepare();
  results();
  raf = requestAnimationFrame(frame);
  return {
    onSettingsChange() {},
    pause,
    destroy() {
      interrupt('画面を終了');
      tracker.destroy();
      cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('pagehide', pause);
      window.removeEventListener('resize', resize);
    },
  };
}
