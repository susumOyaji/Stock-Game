// Gentle synthesized Web Audio API feedback (no external audio files)

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextClass) return null;
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function playTone(
  freq: number,
  duration: number,
  type: OscillatorType = 'sine',
  gainPeak = 0.08,
  delay = 0
): void {
  try {
    const ctx = getCtx();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime + delay);

    gain.gain.setValueAtTime(0.0001, ctx.currentTime + delay);
    gain.gain.exponentialRampToValueAtTime(gainPeak, ctx.currentTime + delay + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + delay + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(ctx.currentTime + delay);
    osc.stop(ctx.currentTime + delay + duration + 0.02);
  } catch {
    // Ignore audio playback errors
  }
}

export function playSound(
  effect: 'buy' | 'sell' | 'skill' | 'quest' | 'turn_up' | 'turn_down' | 'crash' | 'victory',
  muted: boolean
): void {
  if (muted) return;

  switch (effect) {
    case 'buy':
      playTone(440, 0.09, 'triangle', 0.07);
      playTone(587.33, 0.12, 'triangle', 0.06, 0.05);
      break;
    case 'sell':
      playTone(523.25, 0.08, 'sine', 0.07);
      playTone(659.25, 0.12, 'sine', 0.07, 0.06);
      break;
    case 'skill':
      playTone(392, 0.12, 'triangle', 0.06);
      playTone(523.25, 0.12, 'triangle', 0.06, 0.07);
      playTone(783.99, 0.22, 'sine', 0.06, 0.14);
      break;
    case 'quest':
      playTone(523.25, 0.12, 'triangle', 0.07);
      playTone(659.25, 0.12, 'triangle', 0.07, 0.09);
      playTone(783.99, 0.14, 'triangle', 0.07, 0.18);
      playTone(1046.5, 0.3, 'sine', 0.07, 0.27);
      break;
    case 'turn_up':
      playTone(349.23, 0.12, 'triangle', 0.05);
      playTone(440, 0.18, 'triangle', 0.05, 0.07);
      break;
    case 'turn_down':
      playTone(293.66, 0.15, 'triangle', 0.05);
      playTone(246.94, 0.22, 'sine', 0.05, 0.08);
      break;
    case 'crash':
      playTone(164.81, 0.28, 'sawtooth', 0.04);
      playTone(130.81, 0.38, 'triangle', 0.06, 0.06);
      break;
    case 'victory':
      playTone(523.25, 0.14, 'triangle', 0.07);
      playTone(659.25, 0.14, 'triangle', 0.07, 0.11);
      playTone(783.99, 0.14, 'triangle', 0.07, 0.22);
      playTone(1046.5, 0.45, 'sine', 0.08, 0.33);
      break;
  }
}
