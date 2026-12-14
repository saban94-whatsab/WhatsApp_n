export const NOA_ALERT_MP3_PATH = '/sounds/noa_alert.mp3';
const AUDIO_PREF_STORAGE_KEY = 'noa_rami_audio_enabled';

let cachedAudioElement: HTMLAudioElement | null = null;
let audioUnlocked = false;
let lastPlayedAtMs = 0;
const listeners = new Set<(enabled: boolean) => void>();

export function isNoaAudioEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = localStorage.getItem(AUDIO_PREF_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
  } catch {
    // Ignore storage read restrictions
  }
  return true;
}

export function setNoaAudioEnabled(enabled: boolean): boolean {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(AUDIO_PREF_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // Ignore storage write restrictions
    }
  }
  listeners.forEach((fn) => fn(enabled));
  return enabled;
}

export function subscribeNoaAudioPreference(cb: (enabled: boolean) => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!cachedAudioElement) {
    cachedAudioElement = new Audio(NOA_ALERT_MP3_PATH);
    cachedAudioElement.preload = 'auto';
    cachedAudioElement.volume = 0.85;
  }
  return cachedAudioElement;
}

/**
 * Unlocks HTMLAudioElement safely on mobile/desktop inside a user gesture handler
 * so subsequent background SSE / OneSignal / dual-injection events can play sound cleanly.
 */
export async function unlockNoaAlertAudio(): Promise<boolean> {
  const el = getAudioElement();
  if (!el) return false;
  if (audioUnlocked) return true;
  try {
    const prevVol = el.volume;
    el.volume = 0.01;
    el.currentTime = 0;
    await el.play();
    el.pause();
    el.currentTime = 0;
    el.volume = prevVol;
    audioUnlocked = true;
    return true;
  } catch {
    return false;
  }
}

function playWebAudioFallbackChime(): boolean {
  if (typeof window === 'undefined') return false;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
  if (!AudioCtx) return false;
  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [880, 1174.66];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.14, now + idx * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.25);
    });
    setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
    return true;
  } catch {
    return false;
  }
}

export async function playNoaAlertSound(options?: {
  force?: boolean;
  minIntervalMs?: number;
}): Promise<{played: boolean; via: 'mp3' | 'webaudio' | 'muted' | 'blocked'}> {
  if (!options?.force && !isNoaAudioEnabled()) {
    return {played: false, via: 'muted'};
  }

  const now = Date.now();
  const throttle = options?.minIntervalMs ?? 900;
  if (!options?.force && now - lastPlayedAtMs < throttle) {
    return {played: false, via: 'muted'};
  }
  lastPlayedAtMs = now;

  const el = getAudioElement();
  if (el) {
    try {
      el.pause();
      el.currentTime = 0;
      el.volume = 0.85;
      await el.play();
      audioUnlocked = true;
      return {played: true, via: 'mp3'};
    } catch {
      const fallbackOk = playWebAudioFallbackChime();
      return {played: fallbackOk, via: fallbackOk ? 'webaudio' : 'blocked'};
    }
  }

  const fallbackOk = playWebAudioFallbackChime();
  return {played: fallbackOk, via: fallbackOk ? 'webaudio' : 'blocked'};
}
