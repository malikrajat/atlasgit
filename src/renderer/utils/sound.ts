/** Small WebAudio notification chime (no audio assets required). */
let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch {
    return null;
  }
}

export function playNotificationSound(kind: 'success' | 'error' | 'warning' | 'info' = 'info'): void {
  const ctx = getCtx();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const notes = kind === 'success' ? [660, 880] : kind === 'error' ? [330, 220] : kind === 'warning' ? [440, 392] : [660];
    const volume = kind === 'error' ? 0.11 : 0.075;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = now + i * 0.11;
      const end = start + 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(volume, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.onended = () => { try { gain.disconnect(); osc.disconnect(); } catch { /* already disconnected */ } };
      osc.start(start);
      osc.stop(end + 0.02);
    });
  } catch {
    /* audio unavailable or blocked */
  }
}
