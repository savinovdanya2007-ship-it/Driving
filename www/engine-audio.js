import * as THREE from 'three';

// Звук мотора. Работает без сэмплов: синтез, отдельно от game.js.
const engineAudio = {
  ctx: null,
  enabled: true,
  masterGain: null,
  pulseOsc: null,
  pulseGain: null,
  noiseFilter: null,
  lowFilter: null,
  noiseAmp: null,
  noiseSrc: null,
  vibOsc: null,
  vibGain: null,
  smoothRpm: 900
};

export function getEngineAudio() {
  return engineAudio;
}

export async function initEngineAudio() {
  if (engineAudio.ctx) {
    if (engineAudio.ctx.state === 'suspended') await engineAudio.ctx.resume();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();

  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.0001;

  // Низкий гул (основной тон мотора)
  const pulseOsc = ctx.createOscillator();
  pulseOsc.type = 'sawtooth';
  pulseOsc.frequency.value = 28;
  const pulseGain = ctx.createGain();
  pulseGain.gain.value = 0.3;

  // Вибрация холостого хода (прерывистость четырёх цилиндров)
  const vibOsc = ctx.createOscillator();
  vibOsc.type = 'sine';
  vibOsc.frequency.value = 9;
  const vibGain = ctx.createGain();
  vibGain.gain.value = 0.15;
  vibOsc.connect(vibGain);

  // Шум выхлопа
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = buf;
  noiseSrc.loop = true;

  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = 120;
  noiseFilter.Q.value = 1.1;

  const lowFilter = ctx.createBiquadFilter();
  lowFilter.type = 'lowpass';
  lowFilter.frequency.value = 230;

  const noiseAmp = ctx.createGain();
  noiseAmp.gain.value = 0.6;

  // Соединения
  pulseOsc.connect(pulseGain);
  pulseGain.connect(masterGain);
  vibGain.connect(noiseAmp.gain);
  noiseSrc.connect(noiseFilter);
  noiseFilter.connect(lowFilter);
  lowFilter.connect(noiseAmp);
  noiseAmp.connect(masterGain);
  masterGain.connect(ctx.destination);

  pulseOsc.start();
  vibOsc.start();
  noiseSrc.start();

  Object.assign(engineAudio, {
    ctx, masterGain, pulseOsc, pulseGain, noiseFilter, lowFilter, noiseAmp, noiseSrc, vibOsc, vibGain
  });
}

// Вызывать каждый кадр из stepPhysics.
// rpm: текущие обороты, gas: 0..1 (газ), running: мотор работает
export function updateEngineAudio(rpm, gas, running, redline = 6000) {
  const a = engineAudio;
  if (!a.ctx || !a.masterGain) return;
  const now = a.ctx.currentTime;

  if (!a.enabled || !running || rpm <= 60) {
    a.masterGain.gain.setTargetAtTime(0.0001, now, 0.08);
    return;
  }

  // Плавные обороты для звука, чтобы не было скачков
  a.smoothRpm += (rpm - a.smoothRpm) * 0.15;
  const ratio = THREE.MathUtils.clamp(a.smoothRpm / redline, 0, 1.1);

  // Основной тон растёт с оборотами
  a.pulseOsc.frequency.setTargetAtTime(THREE.MathUtils.clamp(a.smoothRpm / 30, 25, 220), now, 0.05);
  a.pulseGain.gain.setTargetAtTime(0.25 + gas * 0.2, now, 0.05);

  // Вибрация холостого хода сильнее на низких оборотах
  const idleFactor = THREE.MathUtils.clamp(1 - ratio * 3, 0, 1);
  a.vibOsc.frequency.setTargetAtTime(6 + ratio * 14, now, 0.05);
  a.vibGain.gain.setTargetAtTime(0.1 + idleFactor * 0.3, now, 0.05);

  // Выхлоп: открывается при газе
  a.noiseFilter.frequency.setTargetAtTime(90 + ratio * 260 + gas * 120, now, 0.04);
  a.lowFilter.frequency.setTargetAtTime(160 + ratio * 260 + gas * 200, now, 0.05);

  // Громкость растёт с оборотами и газом, при сбросе газа быстро падает
  const vol = 0.35 + ratio * 0.25 + gas * 0.25;
  a.masterGain.gain.setTargetAtTime(vol, now, gas > 0.05 ? 0.04 : 0.1);
}

export function setEngineSoundEnabled(on) {
  engineAudio.enabled = on;
}