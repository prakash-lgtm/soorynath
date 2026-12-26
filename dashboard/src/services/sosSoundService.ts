export const SOS_ALERT_SOUND_PATH = '/sounds/sos-alert.mp3';

export interface AudioPlaybackElement {
  src: string;
  currentTime: number;
  loop: boolean;
  onended: (() => void) | null;
  play: () => Promise<void>;
  pause: () => void;
  load?: () => void;
}

export interface SosSoundState {
  isPlaying: boolean;
  isAutoplayBlocked: boolean;
}

export function shouldEnableSoundDefault(savedValue: string | null): boolean {
  return savedValue !== 'false';
}

const playWebAudioFallback = (): void => {
  try {
    if (typeof window === 'undefined') return;
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;

    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174.66, ctx.currentTime + 0.15);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.3);

    gain.gain.setValueAtTime(0.2, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start();
    osc.stop(ctx.currentTime + 0.55);
  } catch (e) {
    console.debug('Fallback audio unavailable:', e);
  }
};

const defaultCreateAudio = (src: string): AudioPlaybackElement | null => {
  if (typeof Audio === 'undefined') return null;
  const el = new Audio(src);
  el.preload = 'auto';
  return el as unknown as AudioPlaybackElement;
};

export interface SosSoundControllerOptions {
  soundSrc?: string;
  createAudio?: (src: string) => AudioPlaybackElement | null;
  fallbackPlay?: () => void;
}

export class SosSoundController {
  private readonly soundSrc: string;
  private readonly createAudio: (src: string) => AudioPlaybackElement | null;
  private readonly fallbackPlay: () => void;
  private audio: AudioPlaybackElement | null = null;
  private isPlayingState = false;
  private isAutoplayBlockedState = false;
  private pendingPlayOnUnlock = false;
  private listeners = new Set<() => void>();
  private unlockCleanup: (() => void) | null = null;

  constructor(options: SosSoundControllerOptions = {}) {
    this.soundSrc = options.soundSrc ?? SOS_ALERT_SOUND_PATH;
    this.createAudio = options.createAudio ?? defaultCreateAudio;
    this.fallbackPlay = options.fallbackPlay ?? playWebAudioFallback;
  }

  getState(): SosSoundState {
    return {
      isPlaying: this.isPlayingState,
      isAutoplayBlocked: this.isAutoplayBlockedState,
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private ensureAudio(): AudioPlaybackElement | null {
    if (!this.audio) {
      this.audio = this.createAudio(this.soundSrc);
      if (this.audio) {
        this.audio.loop = false;
        this.audio.onended = () => {
          this.isPlayingState = false;
          this.notify();
        };
      }
    }
    return this.audio;
  }

  private isAutoplayError(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
    return name === 'NotAllowedError';
  }

  async play(options?: { loop?: boolean }): Promise<boolean> {
    const audio = this.ensureAudio();
    if (!audio) {
      this.fallbackPlay();
      return false;
    }

    try {
      audio.pause();
      audio.currentTime = 0;
      audio.loop = options?.loop ?? false;
      this.pendingPlayOnUnlock = false;
      await audio.play();
      this.isAutoplayBlockedState = false;
      this.isPlayingState = true;
      this.notify();
      return true;
    } catch (err: unknown) {
      if (this.isAutoplayError(err)) {
        this.isAutoplayBlockedState = true;
        this.isPlayingState = false;
        this.pendingPlayOnUnlock = true;
        this.notify();
        return false;
      }

      console.debug('Failed to play SOS MP3, falling back to Web Audio tone:', err);
      this.isPlayingState = false;
      this.notify();
      this.fallbackPlay();
      return false;
    }
  }

  stop(): void {
    this.pendingPlayOnUnlock = false;
    if (this.audio) {
      try {
        this.audio.pause();
        this.audio.currentTime = 0;
      } catch {
        // Ignore audio reset errors
      }
    }
    if (this.isPlayingState || this.isAutoplayBlockedState) {
      this.isPlayingState = false;
      this.isAutoplayBlockedState = false;
      this.notify();
    }
  }

  async unlock(): Promise<boolean> {
    const wasBlocked = this.isAutoplayBlockedState;
    const shouldReplay = this.pendingPlayOnUnlock || wasBlocked;

    const audio = this.ensureAudio();
    if (!audio) {
      this.isAutoplayBlockedState = false;
      this.pendingPlayOnUnlock = false;
      this.notify();
      return false;
    }

    if (shouldReplay) {
      return this.play();
    }

    try {
      audio.load?.();
      this.isAutoplayBlockedState = false;
      this.notify();
      return true;
    } catch {
      return false;
    }
  }

  initAutoUnlock(): () => void {
    if (typeof window === 'undefined' || this.unlockCleanup) {
      return this.unlockCleanup ?? (() => {});
    }

    const handleGesture = () => {
      if (this.pendingPlayOnUnlock || this.isAutoplayBlockedState) {
        void this.unlock();
      } else {
        this.ensureAudio()?.load?.();
      }
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('keydown', handleGesture);
      this.unlockCleanup = null;
    };

    window.addEventListener('pointerdown', handleGesture, { once: true, passive: true });
    window.addEventListener('keydown', handleGesture, { once: true, passive: true });

    this.unlockCleanup = () => {
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('keydown', handleGesture);
      this.unlockCleanup = null;
    };

    return this.unlockCleanup;
  }

  dispose(): void {
    this.stop();
    this.unlockCleanup?.();
    this.listeners.clear();
  }
}

export const sosSoundService = new SosSoundController();
