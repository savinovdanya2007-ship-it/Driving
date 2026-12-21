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

  // Ровный низкий тон мотора, без модуляции
  const pulseOsc = ctx.createOscillator();
  pulseOsc.type = 'sawtooth';
  pulseOsc.frequency.value = 40;
  const pulseGain = ctx.createGain();
  pulseGain.gain.value = 0.12;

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
  noiseFilter.Q.value = 0.9;

  const lowFilter = ctx.createBiquadFilter();
  lowFilter.type = 'lowpass';
  lowFilter.frequency.value = 260;

  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.08;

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
    a.masterGain.gain.setTargetAtTime(0.0001, now, 0.1);
    return;
  }

  a.smoothRpm += (rpm - a.smoothRpm) * 0.1;
  const ratio = THREE.MathUtils.clamp(a.smoothRpm / redline, 0, 1);

  a.pulseOsc.frequency.setTargetAtTime(THREE.MathUtils.clamp(a.smoothRpm / 25, 30, 160), now, 0.12);
  a.noiseFilter.frequency.setTargetAtTime(100 + ratio * 180 + gas * 80, now, 0.12);
  a.lowFilter.frequency.setTargetAtTime(220 + ratio * 160 + gas * 120, now, 0.12);

  const vol = 0.18 + ratio * 0.12 + gas * 0.1;
  a.masterGain.gain.setTargetAtTime(vol, now, gas > 0.05 ? 0.08 : 0.15);
}

export function setEngineSoundEnabled(on) {
  engineAudio.enabled = on;
}