export type Difficulty = 'gentle' | 'normal' | 'challenge';
export type Handedness = 'right' | 'left';

export interface AppSettings {
  difficulty: Difficulty;
  handedness: Handedness;
  volume: number;
  muted: boolean;
  reducedMotion: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  difficulty: 'gentle',
  handedness: 'right',
  volume: 0.45,
  muted: false,
  reducedMotion: false,
};

const STORAGE_KEY = 'touchplay-mobile-settings-v1';

export function loadSettings(): AppSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const difficulty: Difficulty =
      parsed.difficulty === 'gentle' || parsed.difficulty === 'normal' || parsed.difficulty === 'challenge'
        ? parsed.difficulty
        : DEFAULT_SETTINGS.difficulty;
    const handedness: Handedness =
      parsed.handedness === 'left' || parsed.handedness === 'right'
        ? parsed.handedness
        : DEFAULT_SETTINGS.handedness;
    const volume =
      typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
        ? Math.max(0, Math.min(1, parsed.volume))
        : DEFAULT_SETTINGS.volume;
    return {
      difficulty,
      handedness,
      volume,
      muted: Boolean(parsed.muted),
      reducedMotion: Boolean(parsed.reducedMotion),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage quota or private mode errors are non-fatal.
  }
}
