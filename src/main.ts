import './style.css';
import { mountMotion } from './motion/view.ts';
import { MobileAudio } from './core/audio.ts';
import { MOBILE_GAMES, type GameId } from './core/catalog.ts';
import { mountCelebration } from './core/celebration.ts';
import { loadSettings, saveSettings, type AppSettings, type Difficulty, type Handedness } from './core/settings.ts';
import { mountGyroMaze } from './games/gyro-maze/view.ts';
import { mountPinchOverlap } from './games/pinch-overlap/view.ts';
import { mountSwipeMatch, type GameViewController } from './games/swipe-match/view.ts';
import { mountThreeRing } from './games/three-ring/view.ts';
import { mountTwoHandGoal } from './games/two-hand/view.ts';
import { mountSensorCheck } from './ui/sensor-check.ts';

const app = document.querySelector<HTMLElement>('#app')!;
app.innerHTML = `
  <div class="shell">
    <header class="topbar">
      <div class="topbar-left">
        <button type="button" class="icon-btn" data-nav="home" hidden>← もどる</button>
        <h1 class="app-title" data-role="title">ゆびさきあそび スマホ版</h1>
      </div>
      <div class="topbar-right">
        <button type="button" class="icon-btn" data-action="sensor-check">タッチ確認</button>
        <button type="button" class="icon-btn" data-action="toggle-settings">設定</button>
      </div>
    </header>

    <main class="main-area">
      <section class="home-view" data-view="home"></section>
      <section class="play-view" data-view="play" hidden></section>
    </main>

    <div class="settings-backdrop" data-role="settings-modal" hidden>
      <div class="settings-sheet" role="dialog" aria-label="あそびの設定">
        <div class="settings-header">
          <h2>あそびの設定</h2>
          <button type="button" class="icon-btn" data-action="close-settings">とじる</button>
        </div>
        <div class="settings-body">
          <div class="setting-row">
            <label>やりやすさ</label>
            <div class="segmented" data-setting="difficulty">
              <button type="button" class="seg-btn" data-val="gentle">ゆったり</button>
              <button type="button" class="seg-btn" data-val="normal">ふつう</button>
              <button type="button" class="seg-btn" data-val="challenge">チャレンジ</button>
            </div>
          </div>
          <div class="setting-row">
            <label>きき手（配置のむき）</label>
            <div class="segmented" data-setting="handedness">
              <button type="button" class="seg-btn" data-val="right">みぎ</button>
              <button type="button" class="seg-btn" data-val="left">ひだり</button>
            </div>
          </div>
          <div class="setting-row">
            <label for="vol-slider">おとの大きさ</label>
            <input id="vol-slider" type="range" min="0" max="1" step="0.05" data-setting="volume" />
          </div>
          <div class="setting-row inline-check">
            <label for="mute-check">消音（おとを消す）</label>
            <input id="mute-check" type="checkbox" data-setting="muted" />
          </div>
          <div class="setting-row inline-check">
            <label for="motion-check">うごきを減らす（お祝い紙吹雪を静止）</label>
            <input id="motion-check" type="checkbox" data-setting="reducedMotion" />
          </div>
          <button type="button" class="ghost-btn" data-action="test-sound">音をためす</button>
        </div>
      </div>
    </div>
  </div>
`;

const homeView = app.querySelector<HTMLElement>('[data-view="home"]')!;
const playView = app.querySelector<HTMLElement>('[data-view="play"]')!;
const backBtn = app.querySelector<HTMLButtonElement>('[data-nav="home"]')!;
const sensorCheckBtn = app.querySelector<HTMLButtonElement>('[data-action="sensor-check"]')!;
const titleEl = app.querySelector<HTMLElement>('[data-role="title"]')!;
const settingsModal = app.querySelector<HTMLElement>('[data-role="settings-modal"]')!;
const shellEl = app.querySelector<HTMLElement>('.shell')!;

let settings: AppSettings = loadSettings();
const audio = new MobileAudio();
audio.setOutput(settings.volume, settings.muted);
const celebration = mountCelebration(shellEl, settings.reducedMotion);

let activeController: GameViewController | null = null;
let currentScreen: 'home' | GameId | 'sensor-check' | 'motion' = 'home';

function renderHome(): void {
  homeView.innerHTML = `
    <button class="motion-link" data-action="motion">
      <svg viewBox="0 0 64 64" width="58" height="58" aria-hidden="true"><circle cx="32" cy="32" r="24" fill="none" stroke="#b7c8ff" stroke-width="3" stroke-dasharray="4 5"/><path d="M15 43 Q32 8 49 28" stroke="#fff" stroke-width="4" fill="none"/><circle cx="15" cy="43" r="8" fill="#ffcb69"/><circle cx="49" cy="28" r="10" fill="#82efd9"/><circle cx="49" cy="28" r="4" fill="#2145a0"/></svg>
      <span><strong>動作チェック</strong>27の動作でタイムとスコアを比較</span>
      <span aria-hidden="true">›</span>
    </button>
    <div class="home-intro">
      <p>スマホ・タブレットのタッチと傾きで遊べる、指の微細運動トレーニング試作（v0.1）です。</p>
    </div>
    <div class="game-grid">
      ${MOBILE_GAMES.map(
        (g) => `
        <button type="button" class="game-card tone-${g.accent}" data-open-game="${g.id}">
          <div class="card-top">
            <span class="card-num">あそび ${g.number}</span>
            <span class="status-pill status-${g.statusTone}">${g.statusLabel}</span>
          </div>
          <div class="card-title-row">
            <span class="card-icon" aria-hidden="true">${g.icon}</span>
            <h2>${g.title}</h2>
          </div>
          <div class="card-badge">${g.badge}</div>
          <p class="card-desc">${g.description}</p>
        </button>
      `,
      ).join('')}
    </div>
  `;
}

function exitToHome(): void {
  celebration.stop();
  audio.stop();
  if (activeController) {
    activeController.destroy();
    activeController = null;
  }
  currentScreen = 'home';
  playView.hidden = true;
  playView.innerHTML = '';
  homeView.hidden = false;
  backBtn.hidden = true;
  sensorCheckBtn.hidden = false;
  titleEl.textContent = 'ゆびさきあそび スマホ版';
  if (location.hash) history.replaceState(null, '', '#');
}

function openScreen(target: GameId | 'sensor-check' | 'motion'): void {
  celebration.stop();
  audio.stop();
  if (activeController) {
    activeController.destroy();
    activeController = null;
  }
  currentScreen = target;
  homeView.hidden = true;
  playView.hidden = false;
  backBtn.hidden = false;
  sensorCheckBtn.hidden = target === 'sensor-check';

  const ctx = {
    stageHost: playView,
    settings,
    audio,
    onCelebrate: () => celebration.start(settings.reducedMotion),
    onExit: exitToHome,
  };

  if (target === 'motion') {
    titleEl.textContent = '動作チェック';
    activeController = mountMotion(ctx);
  } else if (target === 'sensor-check') {
    titleEl.textContent = 'タッチ・傾きの確認';
    activeController = mountSensorCheck(ctx);
  } else if (target === 'swipe') {
    titleEl.textContent = '●と〇を あわせる';
    activeController = mountSwipeMatch(ctx);
  } else if (target === 'pinch') {
    titleEl.textContent = '〇と●を かさねる';
    activeController = mountPinchOverlap(ctx);
  } else if (target === 'three-ring') {
    titleEl.textContent = '三色の●を 〇に出し入れ';
    activeController = mountThreeRing(ctx);
  } else if (target === 'gyro-maze') {
    titleEl.textContent = 'かたむけて ボールを穴へ';
    activeController = mountGyroMaze(ctx);
  } else {
    titleEl.textContent = '両手の親指と人差し指でゴール';
    activeController = mountTwoHandGoal(ctx);
  }
  location.hash = target;
}

function syncSettingsUi(): void {
  settingsModal.querySelectorAll<HTMLButtonElement>('[data-setting="difficulty"] .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.val === settings.difficulty);
  });
  settingsModal.querySelectorAll<HTMLButtonElement>('[data-setting="handedness"] .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.val === settings.handedness);
  });
  const volInput = settingsModal.querySelector<HTMLInputElement>('[data-setting="volume"]')!;
  volInput.value = String(settings.volume);
  const muteInput = settingsModal.querySelector<HTMLInputElement>('[data-setting="muted"]')!;
  muteInput.checked = settings.muted;
  const motionInput = settingsModal.querySelector<HTMLInputElement>('[data-setting="reducedMotion"]')!;
  motionInput.checked = settings.reducedMotion;
}

function updateSettings(partial: Partial<AppSettings>): void {
  settings = { ...settings, ...partial };
  saveSettings(settings);
  audio.setOutput(settings.volume, settings.muted);
  celebration.setReducedMotion(settings.reducedMotion);
  activeController?.onSettingsChange(settings);
  syncSettingsUi();
}

renderHome();
syncSettingsUi();

homeView.addEventListener('click', (ev) => {
  if ((ev.target as HTMLElement).closest('[data-action="motion"]')) return openScreen('motion');
  const card = (ev.target as HTMLElement).closest<HTMLElement>('[data-open-game]');
  if (!card) return;
  void audio.unlock();
  audio.play('tap');
  openScreen(card.dataset.openGame as GameId);
});

backBtn.addEventListener('click', () => exitToHome());
sensorCheckBtn.addEventListener('click', () => {
  void audio.unlock();
  openScreen('sensor-check');
});

app.querySelector('[data-action="toggle-settings"]')?.addEventListener('click', () => {
  activeController?.pause?.();
  syncSettingsUi();
  settingsModal.hidden = false;
});
app.querySelector('[data-action="close-settings"]')?.addEventListener('click', () => {
  settingsModal.hidden = true;
});
settingsModal.addEventListener('click', (ev) => {
  if (ev.target === settingsModal) settingsModal.hidden = true;
});

settingsModal.querySelectorAll<HTMLButtonElement>('[data-setting="difficulty"] .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => updateSettings({ difficulty: btn.dataset.val as Difficulty }));
});
settingsModal.querySelectorAll<HTMLButtonElement>('[data-setting="handedness"] .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => updateSettings({ handedness: btn.dataset.val as Handedness }));
});
settingsModal.querySelector<HTMLInputElement>('[data-setting="volume"]')?.addEventListener('input', (ev) => {
  updateSettings({ volume: Number((ev.target as HTMLInputElement).value) });
});
settingsModal.querySelector<HTMLInputElement>('[data-setting="muted"]')?.addEventListener('change', (ev) => {
  updateSettings({ muted: (ev.target as HTMLInputElement).checked });
});
settingsModal.querySelector<HTMLInputElement>('[data-setting="reducedMotion"]')?.addEventListener('change', (ev) => {
  updateSettings({ reducedMotion: (ev.target as HTMLInputElement).checked });
});
settingsModal.querySelector('[data-action="test-sound"]')?.addEventListener('click', async () => {
  await audio.unlock();
  audio.play('score');
});

window.addEventListener('hashchange', () => {
  const h = location.hash.replace(/^#/, '');
  if (!h && currentScreen !== 'home') {
    exitToHome();
  } else if (
    (h === 'swipe' || h === 'pinch' || h === 'three-ring' || h === 'gyro-maze' || h === 'two-hand' || h === 'sensor-check' || h === 'motion') &&
    h !== currentScreen
  ) {
    openScreen(h);
  }
});

if (location.hash) {
  const h = location.hash.replace(/^#/, '');
  if (h === 'swipe' || h === 'pinch' || h === 'three-ring' || h === 'gyro-maze' || h === 'two-hand' || h === 'sensor-check' || h === 'motion') {
    openScreen(h);
  }
}
