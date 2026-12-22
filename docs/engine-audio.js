import * as THREE from 'three';

const engineAudio = {
  ctx: null,
  enabled: true,
  masterGain: null,
  pulseOsc: null,
  pulseGain: null,
  noiseFilter: null,
  lowFilter: null,
  noiseGain: null,
  smoothRpm: 900,
  smoothGas: 0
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

  // Низкий тон мотора: синус вместо пилы, без резкого обертона
  const pulseOsc = ctx.createOscillator();
  pulseOsc.type = 'sine';
  pulseOsc.frequency.value = 36;
  const pulseGain = ctx.createGain();
  pulseGain.gain.value = 0.1;

  // Шум выхлопа, мягко отфильтрованный
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = buf;
  noiseSrc.loop = true;

  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = 110;
  noiseFilter.Q.value = 0.7;

  const lowFilter = ctx.createBiquadFilter();
  lowFilter.type = 'lowpass';
  lowFilter.frequency.value = 240;

  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.07;

  pulseOsc.connect(pulseGain);
  pulseGain.connect(masterGain);
  noiseSrc.connect(noiseFilter);
  noiseFilter.connect(lowFilter);
  lowFilter.connect(noiseGain);
  noiseGain.connect(masterGain);
  masterGain.connect(ctx.destination);

  pulseOsc.start();
  noiseSrc.start();

  Object.assign(engineAudio, {
    ctx, masterGain, pulseOsc, pulseGain, noiseFilter, lowFilter, noiseGain
  });
}

// Вызывать каждый кадр. rpm — обороты, gas — газ 0..1, running — мотор работает
export function updateEngineAudio(rpm, gas, running, redline = 6000) {
  const a = engineAudio;
  if (!a.ctx || !a.masterGain) return;
  const now = a.ctx.currentTime;

  if (!a.enabled || !running || rpm <= 60) {
    a.masterGain.gain.setTargetAtTime(0.0001, now, 0.15);
    return;
  }

  // Сглаживаем и обороты, и газ, чтобы не было рывков громкости
  a.smoothRpm += (rpm - a.smoothRpm) * 0.06;
  a.smoothGas += (gas - a.smoothGas) * 0.08;
  const ratio = THREE.MathUtils.clamp(a.smoothRpm / redline, 0, 1);

  // Частота тона плавно растёт с оборотами, без привязки к газу
  a.pulseOsc.frequency.setTargetAtTime(THREE.MathUtils.clamp(a.smoothRpm / 25, 30, 160), now, 0.2);
  a.noiseFilter.frequency.setTargetAtTime(100 + ratio * 150 + a.smoothGas * 60, now, 0.2);
  a.lowFilter.frequency.setTargetAtTime(220 + ratio * 120 + a.smoothGas * 80, now, 0.2);

  // На холостом громкость почти постоянная, газ добавляет только под нагрузкой
  const vol = 0.16 + ratio * 0.1 + a.smoothGas * 0.08;
  a.masterGain.gain.setTargetAtTime(vol, now, 0.2);
}

export function setEngineSoundEnabled(on) {
  engineAudio.enabled = on;
}