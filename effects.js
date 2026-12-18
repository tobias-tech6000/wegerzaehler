// Spaß-Stimmen: Effekte, die beim Abspielen über die Stimme gelegt werden.
// pitch: Tonhöhe (1 = normal). Die Stimme wird dafür passend langsamer berechnet, damit das Sprechtempo gleich bleibt.
export const EFFECTS = {
  none:   { label: 'Ohne Effekt', pitch: 1 },
  kobold: { label: 'Kobold (hoch und frech)', pitch: 1.3 },
  riese:  { label: 'Riese (tief und brummig)', pitch: 0.78 },
  robot:  { label: 'Roboter', pitch: 1, ring: 55 },
};

// Baut Quelle -> (Effekt) -> Ziel. Gibt die Quelle zurück (zum Starten/Stoppen).
export function connect(ctx, buffer, effectId, dest) {
  const fx = EFFECTS[effectId] || EFFECTS.none;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = fx.pitch;
  if (fx.ring) {
    // Ringmodulation: Stimme mal Sinuston -> metallischer Roboterklang
    const mod = ctx.createGain(); mod.gain.value = 0;
    const osc = ctx.createOscillator(); osc.frequency.value = fx.ring;
    osc.connect(mod.gain);
    const dry = ctx.createGain(); dry.gain.value = 0.35;
    src.connect(mod).connect(dest);
    src.connect(dry).connect(dest);
    osc.start();
    src.addEventListener('ended', () => { try { osc.stop(); } catch {} });
  } else src.connect(dest);
  return src;
}
// Dauer beim Abspielen
export const playDuration = (buffer, effectId) => buffer.duration / (EFFECTS[effectId] || EFFECTS.none).pitch;
