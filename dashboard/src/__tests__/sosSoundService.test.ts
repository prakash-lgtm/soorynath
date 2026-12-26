import { describe, it, expect, vi } from 'vitest';
import {
  SOS_ALERT_SOUND_PATH,
  SosSoundController,
  shouldEnableSoundDefault,
  type AudioPlaybackElement,
} from '../services/sosSoundService';

describe('SOS Sound Service & Alert Audio Asset', () => {
  it('points to canonical dashboard /sounds/sos-alert.mp3 asset', () => {
    expect(SOS_ALERT_SOUND_PATH).toBe('/sounds/sos-alert.mp3');
  });

  it('defaults soundAlertEnabled to true unless explicitly muted in localStorage', () => {
    expect(shouldEnableSoundDefault(null)).toBe(true);
    expect(shouldEnableSoundDefault('true')).toBe(true);
    expect(shouldEnableSoundDefault('false')).toBe(false);
  });

  it('plays, tracks state, and stops custom SOS MP3 audio cleanly', async () => {
    let pauseCount = 0;
    let playCount = 0;

    const mockAudio: AudioPlaybackElement = {
      src: SOS_ALERT_SOUND_PATH,
      currentTime: 5,
      loop: false,
      onended: null,
      play: async () => {
        playCount += 1;
      },
      pause: () => {
        pauseCount += 1;
      },
    };

    const controller = new SosSoundController({
      createAudio: () => mockAudio,
      fallbackPlay: vi.fn(),
    });

    const states: boolean[] = [];
    const unsub = controller.subscribe(() => {
      states.push(controller.getState().isPlaying);
    });

    const ok = await controller.play();
    expect(ok).toBe(true);
    expect(playCount).toBe(1);
    expect(mockAudio.currentTime).toBe(0);
    expect(controller.getState().isPlaying).toBe(true);

    controller.stop();
    expect(pauseCount).toBeGreaterThanOrEqual(1);
    expect(controller.getState().isPlaying).toBe(false);
    expect(states).toEqual([true, false]);

    await controller.play();
    mockAudio.onended?.();
    expect(controller.getState().isPlaying).toBe(false);

    unsub();
  });

  it('flags autoplay block on NotAllowedError and plays once unlocked', async () => {
    let blocked = true;
    let playAttempts = 0;

    const mockAudio: AudioPlaybackElement = {
      src: SOS_ALERT_SOUND_PATH,
      currentTime: 0,
      loop: false,
      onended: null,
      play: async () => {
        playAttempts += 1;
        if (blocked) {
          const err = new Error('play() failed because user did not interact');
          err.name = 'NotAllowedError';
          throw err;
        }
      },
      pause: () => {},
    };

    const controller = new SosSoundController({
      createAudio: () => mockAudio,
      fallbackPlay: vi.fn(),
    });

    const firstTry = await controller.play();
    expect(firstTry).toBe(false);
    expect(controller.getState().isAutoplayBlocked).toBe(true);
    expect(controller.getState().isPlaying).toBe(false);

    blocked = false;
    const unlocked = await controller.unlock();
    expect(unlocked).toBe(true);
    expect(playAttempts).toBe(2);
    expect(controller.getState().isAutoplayBlocked).toBe(false);
    expect(controller.getState().isPlaying).toBe(true);

    controller.dispose();
  });

  it('supports looping playback until acknowledged/stopped', async () => {
    const mockAudio: AudioPlaybackElement = {
      src: SOS_ALERT_SOUND_PATH,
      currentTime: 0,
      loop: false,
      onended: null,
      play: async () => {},
      pause: () => {},
    };

    const controller = new SosSoundController({
      createAudio: () => mockAudio,
      fallbackPlay: vi.fn(),
    });

    await controller.play({ loop: true });
    expect(mockAudio.loop).toBe(true);
    expect(controller.getState().isPlaying).toBe(true);

    controller.stop();
    expect(controller.getState().isPlaying).toBe(false);
    controller.dispose();
  });
});
