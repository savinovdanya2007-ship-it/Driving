import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const container = document.getElementById('scene-container');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
container.appendChild(renderer.domElement);

const rearCanvas = document.getElementById('rear-mirror');
const leftCanvas = document.getElementById('left-mirror');
const rearRenderer = new THREE.WebGLRenderer({ canvas: rearCanvas, antialias: false });
const leftRenderer = new THREE.WebGLRenderer({ canvas: leftCanvas, antialias: false });

function syncMirrorSizes() {
  if (rearCanvas.clientWidth > 0 && rearCanvas.clientHeight > 0) rearRenderer.setSize(rearCanvas.clientWidth, rearCanvas.clientHeight, false);
  if (leftCanvas.clientWidth > 0 && leftCanvas.clientHeight > 0) leftRenderer.setSize(leftCanvas.clientWidth, leftCanvas.clientHeight, false);
}
syncMirrorSizes();

const CAR_SPECS = {
  vaz2107: {
    name: 'ВАЗ-2107', mass: 1135, wheelbase: 2.424, width: 1.62, wheelRadius: 0.281, finalDrive: 3.9,
    gears: { 'R': -3.53, 'N': 0, '1': 3.67, '2': 2.10, '3': 1.36, '4': 1.00, '5': 0.82 },
    idleRpm: 900, stallRpm: 380, redlineRpm: 6000, flywheelInertia: 0.26, maxClutchTorque: 215, dragArea: 0.72,
    torqueCurve: [[400, 48], [900, 74], [1500, 88], [2500, 104], [3750, 116], [4800, 106], [5300, 96], [6000, 72]],
    sounds: { idle: './assets/2107_idle.ogg', mid: './assets/2107_mid.ogg', high: './assets/2107_high.ogg' }
  },
  vaz2114: {
    name: 'ВАЗ-2114', mass: 1060, wheelbase: 2.46, width: 1.65, wheelRadius: 0.281, finalDrive: 3.7,
    gears: { 'R': -3.53, 'N': 0, '1': 3.636, '2': 1.95, '3': 1.357, '4': 0.941, '5': 0.784 },
    idleRpm: 850, stallRpm: 360, redlineRpm: 6200, flywheelInertia: 0.23, maxClutchTorque: 230, dragArea: 0.62,
    torqueCurve: [[400, 54], [850, 82], [1500, 102], [2700, 120], [4000, 115], [5200, 109], [6200, 82]],
    sounds: { idle: './assets/2114_idle.ogg', mid: './assets/2114_mid.ogg', high: './assets/2114_high.ogg' }
  }
};

function sampleTorqueCurve(curve, rpm) {
  if (rpm <= curve[0][0]) return curve[0][1];
  const last = curve[curve.length - 1];
  if (rpm >= last[0]) return last[1];
  for (let i = 0; i < curve.length - 1; i++) {
    const [r0, t0] = curve[i], [r1, t1] = curve[i + 1];
    if (rpm >= r0 && rpm <= r1) return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
  }
  return last[1];
}

// --- Звук: три слоя на машину (idle / mid / high) + запасной синтез пульса выхлопа ---
const engineAudio = {
  ctx: null, enabled: true,
  pulseOsc: null, pulseGain: null, noiseFilter: null, lowFilter: null, masterGain: null,
  layers: {}, layerGains: {}, layerCarId: null
};

async function loadOptionalSample(ctx, url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await ctx.decodeAudioData(await res.arrayBuffer());
  } catch { return null; }
}

async function initEngineAudio() {
  if (engineAudio.ctx) {
    if (engineAudio.ctx.state === 'suspended') await engineAudio.ctx.resume();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.0001;

  const pulseOsc = ctx.createOscillator();
  pulseOsc.type = 'sine';
  pulseOsc.frequency.value = 28;
  const pulseGain = ctx.createGain();
  pulseGain.gain.value = 0.42;

  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  for (let i = 0; i < ch.length; i++) ch[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buf; noise.loop = true;

  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass'; noiseFilter.frequency.value = 120; noiseFilter.Q.value = 1.25;
  const lowFilter = ctx.createBiquadFilter();
  lowFilter.type = 'lowpass'; lowFilter.frequency.value = 230;
  const noiseAmp = ctx.createGain(); noiseAmp.gain.value = 0.55;

  pulseOsc.connect(pulseGain); pulseGain.connect(noiseAmp.gain);
  noise.connect(noiseFilter); noiseFilter.connect(lowFilter); lowFilter.connect(noiseAmp);
  noiseAmp.connect(masterGain); masterGain.connect(ctx.destination);
  pulseOsc.start(); noise.start();

  Object.assign(engineAudio, { ctx, pulseOsc, pulseGain, noiseFilter, lowFilter, masterGain });
}

// Подгружаем три слоя для выбранной машины; если файлов нет, остаётся синтез
async function loadCarSounds(carId) {
  const a = engineAudio;
  if (!a.ctx || a.layerCarId === carId) return;
  for (const k of Object.keys(a.layers)) { try { a.layers[k].stop(); } catch {} }
  a.layers = {}; a.layerGains = {}; a.layerCarId = carId;
  const spec = CAR_SPECS[carId];
  const [idleBuf, midBuf, highBuf] = await Promise.all([
    loadOptionalSample(a.ctx, spec.sounds.idle),
    loadOptionalSample(a.ctx, spec.sounds.mid),
    loadOptionalSample(a.ctx, spec.sounds.high)
  ]);
  if (a.layerCarId !== carId) return;
  if (!(idleBuf && midBuf && highBuf)) return;
  const bufs = { idle: idleBuf, mid: midBuf, high: highBuf };
  for (const k of ['idle', 'mid', 'high']) {
    const src = a.ctx.createBufferSource();
    src.buffer = bufs[k]; src.loop = true;
    const g = a.ctx.createGain(); g.gain.value = 0.0001;
    src.connect(g); g.connect(a.masterGain); src.start();
    a.layers[k] = src; a.layerGains[k] = g;
  }
}

function updateEngineAudio(rpm, gas, engagement, running, carId) {
  const a = engineAudio;
  if (!a.ctx || !a.masterGain) return;
  const now = a.ctx.currentTime;
  if (!a.enabled || !running || rpm <= 60) {
    a.masterGain.gain.setTargetAtTime(0.0001, now, 0.06);
    if (a.layerGains.idle) for (const k of ['idle', 'mid', 'high']) a.layerGains[k].gain.setTargetAtTime(0.0001, now, 0.06);
    return;
  }
  const is2107 = carId === 'vaz2107';
  const redline = is2107 ? 6000 : 6200;
  const ratio = THREE.MathUtils.clamp(rpm / redline, 0, 1.15);
  a.pulseOsc.frequency.setTargetAtTime(THREE.MathUtils.clamp((rpm / 60) * (is2107 ? 1.0 : 1.3), 12, 140), now, 0.04);
  a.noiseFilter.frequency.setTargetAtTime((is2107 ? 85 : 115) + ratio * 220 + gas * 110, now, 0.05);
  a.lowFilter.frequency.setTargetAtTime(Math.max(115, (is2107 ? 140 : 180) + ratio * 240 + gas * 240 - engagement * 35), now, 0.06);

  if (a.layerGains.idle) {
    const wIdle = THREE.MathUtils.clamp(1 - ratio * 2.2, 0, 1);
    const wHigh = THREE.MathUtils.clamp((ratio - 0.6) / 0.4, 0, 1) * (0.4 + gas * 0.6);
    const wMid = THREE.MathUtils.clamp(1 - wIdle - wHigh + 0.25, 0, 1);
    a.layerGains.idle.gain.setTargetAtTime(0.9 * wIdle * (1 - gas * 0.5), now, 0.05);
    a.layerGains.mid.gain.setTargetAtTime(0.9 * wMid * (0.5 + gas * 0.5), now, 0.05);
    a.layerGains.high.gain.setTargetAtTime(0.9 * wHigh, now, 0.05);
    a.masterGain.gain.setTargetAtTime(0.5 + gas * 0.2, now, 0.05);
    a.pulseGain.gain.setTargetAtTime(0.02, now, 0.05);
  } else {
    a.masterGain.gain.setTargetAtTime((is2107 ? 0.16 : 0.13) + ratio * 0.08 + gas * 0.12, now, 0.05);
    a.pulseGain.gain.setTargetAtTime(0.42, now, 0.05);
  }
}