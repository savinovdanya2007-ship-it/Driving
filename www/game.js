import * as THREE from 'three';

const container = document.getElementById('scene-container');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
container.appendChild(renderer.domElement);

const rearCanvas = document.getElementById('rear-mirror');
const leftCanvas = document.getElementById('left-mirror');
const rearRenderer = new THREE.WebGLRenderer({ canvas: rearCanvas, antialias: false });
const leftRenderer = new THREE.WebGLRenderer({ canvas: leftCanvas, antialias: false });

function syncMirrorSizes() {
  if (rearCanvas.clientWidth > 0 && rearCanvas.clientHeight > 0) {
    rearRenderer.setSize(rearCanvas.clientWidth, rearCanvas.clientHeight, false);
  }
  if (leftCanvas.clientWidth > 0 && leftCanvas.clientHeight > 0) {
    leftRenderer.setSize(leftCanvas.clientWidth, leftCanvas.clientHeight, false);
  }
}
syncMirrorSizes();

const CAR_SPECS = {
  vaz2107: {
    name: 'ВАЗ-2107',
    mass: 1135,
    wheelbase: 2.424,
    width: 1.62,
    length: 4.145,
    wheelRadius: 0.281,
    finalDrive: 3.9,
    gears: { 'R': -3.53, 'N': 0, '1': 3.67, '2': 2.10, '3': 1.36, '4': 1.00, '5': 0.82 },
    idleRpm: 900,
    stallRpm: 380,
    redlineRpm: 6000,
    flywheelInertia: 0.26,
    maxClutchTorque: 215,
    dragArea: 0.72,
    torqueCurve: [
      [400, 48], [900, 74], [1500, 88], [2500, 104],
      [3750, 116], [4800, 106], [5300, 96], [6000, 72]
    ]
  },
  vaz2114: {
    name: 'ВАЗ-2114',
    mass: 1060,
    wheelbase: 2.46,
    width: 1.65,
    length: 4.122,
    wheelRadius: 0.281,
    finalDrive: 3.7,
    gears: { 'R': -3.53, 'N': 0, '1': 3.636, '2': 1.95, '3': 1.357, '4': 0.941, '5': 0.784 },
    idleRpm: 850,
    stallRpm: 360,
    redlineRpm: 6200,
    flywheelInertia: 0.23,
    maxClutchTorque: 230,
    dragArea: 0.62,
    torqueCurve: [
      [400, 54], [850, 82], [1500, 102], [2700, 120],
      [4000, 115], [5200, 109], [6200, 82]
    ]
  }
};

function sampleTorqueCurve(curve, rpm) {
  if (rpm <= curve[0][0]) return curve[0][1];
  const last = curve[curve.length - 1];
  if (rpm >= last[0]) return last[1];
  for (let i = 0; i < curve.length - 1; i++) {
    const [r0, t0] = curve[i];
    const [r1, t1] = curve[i + 1];
    if (rpm >= r0 && rpm <= r1) {
      return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
    }
  }
  return last[1];
}

// --- Web Audio: пульсирующий выхлоп + низкий рык без свиста «Теслы» ---
const engineAudio = {
  ctx: null,
  pulseOsc: null,
  pulseGain: null,
  noiseSource: null,
  noiseFilter: null,
  lowFilter: null,
  masterGain: null,
  enabled: true
};

function initEngineAudio() {
  if (engineAudio.ctx) {
    if (engineAudio.ctx.state === 'suspended') engineAudio.ctx.resume();
    return;
  }
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return;

  const ctx = new AudioCtx();
  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.0001;

  // Низкочастотный пульс цилиндров (LFO модулирует громкость шума)
  const pulseOsc = ctx.createOscillator();
  pulseOsc.type = 'sine';
  pulseOsc.frequency.value = 28;

  const pulseGain = ctx.createGain();
  pulseGain.gain.value = 0.35;

  // Буфер белого шума для выхлопа/впуска
  const bufferSize = ctx.sampleRate * 2;
  const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = noiseBuffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) data[i] = Math.random() * 2 - 1;

  const noiseSource = ctx.createBufferSource();
  noiseSource.buffer = noiseBuffer;
  noiseSource.loop = true;

  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = 140;
  noiseFilter.Q.value = 1.1;

  const lowFilter = ctx.createBiquadFilter();
  lowFilter.type = 'lowpass';
  lowFilter.frequency.value = 240;

  const noiseAmp = ctx.createGain();
  noiseAmp.gain.value = 0.45;

  pulseOsc.connect(pulseGain);
  pulseGain.connect(noiseAmp.gain);

  noiseSource.connect(noiseFilter);
  noiseFilter.connect(lowFilter);
  lowFilter.connect(noiseAmp);
  noiseAmp.connect(masterGain);
  masterGain.connect(ctx.destination);

  pulseOsc.start();
  noiseSource.start();

  engineAudio.ctx = ctx;
  engineAudio.pulseOsc = pulseOsc;
  engineAudio.pulseGain = pulseGain;
  engineAudio.noiseSource = noiseSource;
  engineAudio.noiseFilter = noiseFilter;
  engineAudio.lowFilter = lowFilter;
  engineAudio.masterGain = masterGain;
}

function updateEngineAudio(rpm, gas, engagement, running, carId) {
  if (!engineAudio.ctx || !engineAudio.masterGain) return;
  const now = engineAudio.ctx.currentTime;

  if (!engineAudio.enabled || !running || rpm <= 60) {
    engineAudio.masterGain.gain.setTargetAtTime(0.0001, now, 0.06);
    return;
  }

  const is2107 = carId === 'vaz2107';
  const firingHz = (rpm / 60) * 2;
  const pulseRate = THREE.MathUtils.clamp(firingHz * (is2107 ? 0.5 : 0.65), 12, 160);
  const loadFactor = THREE.MathUtils.clamp(gas * 0.75 + engagement * 0.35, 0, 1);

  engineAudio.pulseOsc.frequency.setTargetAtTime(pulseRate, now, 0.04);
  engineAudio.pulseGain.gain.setTargetAtTime(is2107 ? 0.45 : 0.32, now, 0.05);

  const bandFreq = is2107
    ? 95 + (rpm / 6000) * 240 + gas * 130
    : 120 + (rpm / 6000) * 300 + gas * 150;
  engineAudio.noiseFilter.frequency.setTargetAtTime(bandFreq, now, 0.05);

  // При сбросе газа (gas ~ 0) режем верха, чтобы не было «электрогула»
  const lowCutoff = is2107
    ? 145 + (rpm / 6000) * 280 + gas * 260 - loadFactor * 45
    : 185 + (rpm / 6000) * 350 + gas * 310 - loadFactor * 35;
  engineAudio.lowFilter.frequency.setTargetAtTime(Math.max(110, lowCutoff), now, 0.06);

  const baseVol = is2107 ? 0.14 : 0.11;
  const targetVol = baseVol + (rpm / 6000) * 0.08 + gas * 0.11;
  engineAudio.masterGain.gain.setTargetAtTime(targetVol, now, 0.05);
}

// --- Сцена и мир ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x7dd3fc);
scene.fog = new THREE.Fog(0xbae6fd, 75, 270);

const hemiLight = new THREE.HemisphereLight(0xf0f9ff, 0x3f6212, 1.15);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.45);
sunLight.position.set(45, 70, 35);
sunLight.castShadow = true;
scene.add(sunLight);

const cabinCam = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 320);
const rearCam = new THREE.PerspectiveCamera(52, 152 / 46, 0.2, 190);
const leftCam = new THREE.PerspectiveCamera(54, 110 / 60, 0.2, 190);

const worldGroup = new THREE.Group();
scene.add(worldGroup);

const grassMat = new THREE.MeshStandardMaterial({ color: 0x4d7c2b, roughness: 0.95 });
const grass = new THREE.Mesh(new THREE.PlaneGeometry(650, 650), grassMat);
grass.rotation.x = -Math.PI / 2;
grass.position.y = -0.03;
worldGroup.add(grass);

const roadWidth = 9.6;
const roadLength = 440;
const roadMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.85 });
const road = new THREE.Mesh(new THREE.PlaneGeometry(roadWidth, roadLength), roadMat);
road.rotation.x = -Math.PI / 2;
road.receiveShadow = true;
worldGroup.add(road);

const lineMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
for (const side of [-1, 1]) {
  const edgeLine = new THREE.Mesh(new THREE.PlaneGeometry(0.18, roadLength), lineMat);
  edgeLine.rotation.x = -Math.PI / 2;
  edgeLine.position.set(side * (roadWidth / 2 - 0.35), 0.01, 0);
  worldGroup.add(edgeLine);
}
const dashGeo = new THREE.PlaneGeometry(0.16, 3.4);
for (let z = -roadLength / 2 + 6; z < roadLength / 2 - 6; z += 7.5) {
  const dash = new THREE.Mesh(dashGeo, lineMat);
  dash.rotation.x = -Math.PI / 2;
  dash.position.set(0, 0.01, z);
  worldGroup.add(dash);
}

const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.9 });
const leavesMat = new THREE.MeshStandardMaterial({ color: 0x2f6b24, roughness: 0.85 });
const poleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.6 });
const sceneryTrees = [];
for (let z = -195; z <= 195; z += 22) {
  for (const side of [-1, 1]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.2, 8), poleMat);
    pole.position.set(side * (roadWidth / 2 + 2.2), 2.6, z);
    worldGroup.add(pole);

    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 2.4, 8), trunkMat);
    trunk.position.y = 1.2;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.9, 1), leavesMat);
    crown.position.y = 3.3;
    tree.add(trunk, crown);
    tree.position.set(side * (roadWidth / 2 + 7.5 + (Math.abs(z) % 5)), 0, z + 8);
    worldGroup.add(tree);
    sceneryTrees.push(tree);
  }
}

// --- 3D-машины: чётко разные морды 2107 и 2114 ---
const car = new THREE.Group();
scene.add(car);

const bodyPaintMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, metalness: 0.25, roughness: 0.35 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.2 });
const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.75 });
const lampMat = new THREE.MeshStandardMaterial({ color: 0xfef9c3, emissive: 0xfef08a, emissiveIntensity: 0.35 });

// ВАЗ-2107: классический высокий прямоугольный капот, хром-решётка, вертикальные планки
const front2107Group = new THREE.Group();
const hood2107 = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.1, 1.35), bodyPaintMat);
hood2107.position.set(0, 0.84, -1.35);
const grilleFrame2107 = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.25, 0.1), chromeMat);
grilleFrame2107.position.set(0, 0.72, -2.01);
for (let i = -3; i <= 3; i++) {
  const slat = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.12), darkTrimMat);
  slat.position.set(i * 0.18, 0.72, -2.01);
  front2107Group.add(slat);
}
const bumper2107 = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.15, 0.22), darkTrimMat);
bumper2107.position.set(0, 0.48, -2.06);
const headL2107 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.17, 0.08), lampMat);
headL2107.position.set(-0.62, 0.72, -2.02);
const headR2107 = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.17, 0.08), lampMat);
headR2107.position.set(0.62, 0.72, -2.02);
front2107Group.add(hood2107, grilleFrame2107, bumper2107, headL2107, headR2107);
car.add(front2107Group);

// ВАЗ-2114: покатый «клюв», вытянутые фары и цельный бампер в цвет кузова
const front2114Group = new THREE.Group();
const hood2114 = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.09, 1.38), bodyPaintMat);
hood2114.position.set(0, 0.76, -1.36);
hood2114.rotation.x = 0.13;
const beak2114 = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.14, 0.28), bodyPaintMat);
beak2114.position.set(0, 0.64, -1.96);
beak2114.rotation.x = 0.28;
const lowerIntake2114 = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.11, 0.12), darkTrimMat);
lowerIntake2114.position.set(0, 0.51, -2.02);
const bumper2114 = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.17, 0.24), bodyPaintMat);
bumper2114.position.set(0, 0.44, -2.03);
const headL2114 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.1), lampMat);
headL2114.position.set(-0.56, 0.69, -1.94);
headL2114.rotation.y = 0.22;
const headR2114 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.1), lampMat);
headR2114.position.set(0.56, 0.69, -1.94);
headR2114.rotation.y = -0.22;
front2114Group.add(hood2114, beak2114, lowerIntake2114, bumper2114, headL2114, headR2114);
car.add(front2114Group);

// Торпедо и руль (левый руль, без пересечения с приборкой)
const dashBoard = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.24, 0.42), new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.85 }));
dashBoard.position.set(0, 0.78, -0.78);
car.add(dashBoard);

const pillarMat = new THREE.MeshStandardMaterial({ color: 0x14181f, roughness: 0.75 });
const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), pillarMat);
leftPillar.position.set(-0.76, 1.24, -0.58);
leftPillar.rotation.x = -0.36;
leftPillar.rotation.z = -0.08;
car.add(leftPillar);

const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), pillarMat);
rightPillar.position.set(0.76, 1.24, -0.58);
rightPillar.rotation.x = -0.36;
rightPillar.rotation.z = 0.08;
car.add(rightPillar);

const cabinWheelPivot = new THREE.Group();
cabinWheelPivot.position.set(-0.38, 0.96, -0.34);
cabinWheelPivot.rotation.x = -0.32;
car.add(cabinWheelPivot);

const rimMesh = new THREE.Mesh(
  new THREE.TorusGeometry(0.155, 0.019, 10, 28),
  new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.6 })
);
const spokeMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.29, 0.026, 0.02),
  new THREE.MeshStandardMaterial({ color: 0x262c36, roughness: 0.5 })
);
const topMark = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.04, 0.04), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
topMark.position.set(0, 0.155, 0);
cabinWheelPivot.add(rimMesh, spokeMesh, topMark);

function applyCarModel(carId) {
  const is2107 = carId === 'vaz2107';
  front2107Group.visible = is2107;
  front2114Group.visible = !is2107;
  bodyPaintMat.color.setHex(is2107 ? 0xe2e8f0 : 0x60a5fa);
}

const maxSteerRad = THREE.MathUtils.degToRad(34);
const TWO_PI = Math.PI * 2;

const state = {
  carId: 'vaz2107',
  x: -2.1,
  z: 55,
  yaw: 0,
  vx: 0,
  vz: 0,
  steerAngle: 0,
  gear: 'N',
  engineRunning: true,
  stalled: false,
  rpm: 900,
  handbrake: true,
  totalMeters: 0,
  noStallMeters: 0,
  hitCooldown: 0,
  steerMode: 'buttons',
  autoDrive: false,
  track: 'range',
  weather: 'clear-day',
  unit: 'kmh'
};

const pedals = { clutch: 0, brake: 0, gas: 0 };
const keyInput = { left: false, right: false, clutch: false, brake: false, gas: false };

const homeScreenEl = document.getElementById('home-screen');
const homeSelectedLabelEl = document.getElementById('home-selected-label');
const statCarEl = document.getElementById('stat-car');
const topGearEl = document.getElementById('top-gear');
const topSpeedEl = document.getElementById('top-speed');
const topUnitEl = document.getElementById('top-unit');
const dashGearEl = document.getElementById('dash-gear');
const dashSpeedEl = document.getElementById('dash-speed');
const dashRpmFillEl = document.getElementById('dash-rpm-fill');
const dashRpmTxtEl = document.getElementById('dash-rpm-txt');
const statDistEl = document.getElementById('stat-dist');
const statNoStallEl = document.getElementById('stat-nostall');
const badgeHandbrakeEl = document.getElementById('badge-handbrake');
const hintTextEl = document.getElementById('hint-text');
const btnStartEl = document.getElementById('btn-start');
const btnHandbrakeEl = document.getElementById('btn-handbrake');
const btnAutoDriveEl = document.getElementById('btn-auto-drive');
const btnSoundEl = document.getElementById('btn-sound');
const hitBorderEl = document.getElementById('hit-border');

const homeDraft = { carId: 'vaz2107', track: 'range', weather: 'clear-day', auto: 'manual', unit: 'kmh' };
const trackNames = { range: 'Автодром', highway: 'Трасса', country: 'Сельская дорога' };

function refreshHomeLabel() {
  homeSelectedLabelEl.textContent = `Выбрано: ${CAR_SPECS[homeDraft.carId].name} · ${trackNames[homeDraft.track]}`;
}

function bindPickGroup(selector, field, onSelect) {
  document.querySelectorAll(selector).forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll(selector).forEach((b) => b.classList.remove('selected'));
      btn.classList.add('selected');
      homeDraft[field] = btn.dataset[field.replace('Id', '')] || btn.textContent.trim();
      if (onSelect) onSelect(btn);
      refreshHomeLabel();
    });
  });
}

bindPickGroup('#home-car-grid .car-card', 'carId', (btn) => {
  homeDraft.carId = btn.dataset.car;
  applyCarModel(homeDraft.carId);
});
bindPickGroup('#home-track-grid .pick-btn', 'track', (btn) => { homeDraft.track = btn.dataset.track; });
bindPickGroup('#home-weather-grid .pick-btn', 'weather', (btn) => { homeDraft.weather = btn.dataset.weather; });
bindPickGroup('#home-auto-grid .pick-btn', 'auto', (btn) => { homeDraft.auto = btn.dataset.auto; });
bindPickGroup('#home-unit-grid .pick-btn', 'unit', (btn) => { homeDraft.unit = btn.dataset.unit; });

function applyEnvironmentSettings() {
  if (state.weather === 'clear-day') {
    scene.background = new THREE.Color(0x7dd3fc);
    scene.fog = new THREE.Fog(0xbae6fd, 75, 270);
    hemiLight.intensity = 1.15;
    sunLight.intensity = 1.45;
  } else if (state.weather === 'fog') {
    scene.background = new THREE.Color(0xcbd5e1);
    scene.fog = new THREE.Fog(0xcbd5e1, 18, 95);
    hemiLight.intensity = 0.85;
    sunLight.intensity = 0.75;
  } else {
    scene.background = new THREE.Color(0x0f172a);
    scene.fog = new THREE.Fog(0x0f172a, 35, 150);
    hemiLight.intensity = 0.45;
    sunLight.intensity = 0.35;
  }

  if (state.track === 'range') {
    grassMat.color.setHex(0x4d7c2b);
    roadMat.color.setHex(0x2b3038);
    sceneryTrees.forEach((t, idx) => { t.visible = idx % 2 === 0; });
  } else if (state.track === 'highway') {
    grassMat.color.setHex(0x3f6212);
    roadMat.color.setHex(0x1f242c);
    sceneryTrees.forEach((t) => { t.visible = true; });
  } else {
    grassMat.color.setHex(0x65a30d);
    roadMat.color.setHex(0x373c44);
    sceneryTrees.forEach((t) => { t.visible = true; });
  }

  const spec = CAR_SPECS[state.carId];
  topUnitEl.textContent = state.unit === 'mph' ? 'mph' : 'км/ч';
  statCarEl.textContent = spec.name;
  if (state.engineRunning && state.gear === 'N') state.rpm = spec.idleRpm;
  applyCarModel(state.carId);
}

document.getElementById('btn-launch-game').addEventListener('click', () => {
  initEngineAudio();
  state.carId = homeDraft.carId;
  state.track = homeDraft.track;
  state.weather = homeDraft.weather;
  state.autoDrive = homeDraft.auto === 'auto';
  state.unit = homeDraft.unit;
  applyEnvironmentSettings();
  syncEngineAndBrakeButtons();
  homeScreenEl.classList.add('hidden');
});

document.getElementById('btn-home').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  homeScreenEl.classList.remove('hidden');
});

const pedalUI = {
  clutch: { track: document.querySelector('#pedal-clutch .pedal-track'), fill: document.getElementById('fill-clutch'), cap: document.getElementById('cap-clutch') },
  brake: { track: document.querySelector('#pedal-brake .pedal-track'), fill: document.getElementById('fill-brake'), cap: document.getElementById('cap-brake') },
  gas: { track: document.querySelector('#pedal-gas .pedal-track'), fill: document.getElementById('fill-gas'), cap: document.getElementById('cap-gas') }
};

function renderPedalVisual(key) {
  const val = THREE.MathUtils.clamp(pedals[key], 0, 1);
  const ui = pedalUI[key];
  ui.fill.style.height = `${Math.round(val * 100)}%`;
  const trackH = ui.track.clientHeight || 140;
  const capH = ui.cap.offsetHeight || 26;
  ui.cap.style.bottom = `${Math.round(2 + val * Math.max(0, trackH - capH - 4))}px`;
}

function setPedalValue(key, val) {
  initEngineAudio();
  pedals[key] = THREE.MathUtils.clamp(val, 0, 1);
  renderPedalVisual(key);
}

function bindVerticalPedal(boxId, pedalKey) {
  const box = document.getElementById(boxId);
  const track = box.querySelector('.pedal-track');
  let activePointer = null;
  const updateFromEvent = (e) => {
    const rect = track.getBoundingClientRect();
    setPedalValue(pedalKey, 1 - (e.clientY - rect.top) / rect.height);
  };
  box.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    activePointer = e.pointerId;
    box.setPointerCapture(e.pointerId);
    updateFromEvent(e);
  });
  box.addEventListener('pointermove', (e) => { if (e.pointerId === activePointer) updateFromEvent(e); });
  const release = (e) => { if (e.pointerId === activePointer) { activePointer = null; setPedalValue(pedalKey, 0); } };
  box.addEventListener('pointerup', release);
  box.addEventListener('pointercancel', release);
}
bindVerticalPedal('pedal-clutch', 'clutch');
bindVerticalPedal('pedal-brake', 'brake');
bindVerticalPedal('pedal-gas', 'gas');
['clutch', 'brake', 'gas'].forEach(renderPedalVisual);

const hShifter = document.getElementById('h-shifter');
const gearNodes = Array.from(document.querySelectorAll('.gear-node'));

function setGear(newGear) {
  if (newGear !== 'N' && state.gear !== newGear && pedals.clutch < 0.45) {
    showTempHint('Выжми сцепление перед включением передачи!', true);
    return;
  }
  state.gear = newGear;
  topGearEl.textContent = newGear;
  dashGearEl.textContent = newGear;
  gearNodes.forEach((node) => node.classList.toggle('active', node.dataset.gear === newGear));
}

function pickNearestGearNode(clientX, clientY) {
  let bestGear = null;
  let bestDist = 42;
  for (const node of gearNodes) {
    const r = node.getBoundingClientRect();
    const d = Math.hypot(clientX - (r.left + r.width / 2), clientY - (r.top + r.height / 2));
    if (d < bestDist) { bestDist = d; bestGear = node.dataset.gear; }
  }
  if (bestGear) setGear(bestGear);
}

let shifterPointer = null;
hShifter.addEventListener('pointerdown', (e) => { e.preventDefault(); shifterPointer = e.pointerId; hShifter.setPointerCapture(e.pointerId); pickNearestGearNode(e.clientX, e.clientY); });
hShifter.addEventListener('pointermove', (e) => { if (e.pointerId === shifterPointer) pickNearestGearNode(e.clientX, e.clientY); });
hShifter.addEventListener('pointerup', (e) => { if (e.pointerId === shifterPointer) shifterPointer = null; });

function syncEngineAndBrakeButtons() {
  btnStartEl.classList.toggle('active-green', state.engineRunning);
  btnStartEl.classList.toggle('active-orange', !state.engineRunning);
  btnHandbrakeEl.classList.toggle('active-orange', state.handbrake);
  badgeHandbrakeEl.classList.toggle('hidden', !state.handbrake);
  btnAutoDriveEl.classList.toggle('active-blue', state.autoDrive);
  btnAutoDriveEl.textContent = state.autoDrive ? '🤖 АВТО: ВКЛ' : '🤖 АВТО: ВЫКЛ';
  btnSoundEl.classList.toggle('active-green', engineAudio.enabled);
  btnSoundEl.classList.toggle('active-orange', !engineAudio.enabled);
  btnSoundEl.textContent = engineAudio.enabled ? '🔊 ЗВУК' : '🔇 ТИХО';
}
syncEngineAndBrakeButtons();

btnStartEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  initEngineAudio();
  const spec = CAR_SPECS[state.carId];
  if (state.engineRunning) {
    state.engineRunning = false;
    state.rpm = 0;
  } else if (state.gear === 'N' || pedals.clutch > 0.55) {
    state.engineRunning = true;
    state.stalled = false;
    state.rpm = spec.idleRpm + 120;
  } else {
    showTempHint('Для запуска выжми сцепление или поставь N', true);
  }
  syncEngineAndBrakeButtons();
});

btnHandbrakeEl.addEventListener('pointerdown', (e) => { e.preventDefault(); state.handbrake = !state.handbrake; syncEngineAndBrakeButtons(); });
btnAutoDriveEl.addEventListener('pointerdown', (e) => { e.preventDefault(); state.autoDrive = !state.autoDrive; syncEngineAndBrakeButtons(); });
btnSoundEl.addEventListener('pointerdown', (e) => { e.preventDefault(); initEngineAudio(); engineAudio.enabled = !engineAudio.enabled; syncEngineAndBrakeButtons(); });
document.getElementById('btn-reset').addEventListener('pointerdown', (e) => { e.preventDefault(); resetCar(); });

const steerButtonsWrap = document.getElementById('steer-buttons');
const wheelOverlay = document.getElementById('wheel-overlay');
const btnSteerMode = document.getElementById('btn-steer-mode');

btnSteerMode.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  state.steerMode = state.steerMode === 'buttons' ? 'wheel' : 'buttons';
  const isWheel = state.steerMode === 'wheel';
  steerButtonsWrap.style.display = isWheel ? 'none' : 'flex';
  wheelOverlay.classList.toggle('visible', isWheel);
  btnSteerMode.textContent = isWheel ? '⚙ РУЛЬ' : '⚙ КНОПКИ';
});

function bindHoldBtn(id, key) {
  const el = document.getElementById(id);
  const down = (e) => { e.preventDefault(); initEngineAudio(); keyInput[key] = true; el.classList.add('pressed'); };
  const up = (e) => { e.preventDefault(); keyInput[key] = false; el.classList.remove('pressed'); };
  el.addEventListener('pointerdown', down);
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => el.addEventListener(ev, up));
}
bindHoldBtn('btn-left', 'left');
bindHoldBtn('btn-right', 'right');

let wheelPointer = null;
let lastWheelAngle = 0;
wheelOverlay.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  initEngineAudio();
  wheelPointer = e.pointerId;
  wheelOverlay.setPointerCapture(e.pointerId);
  const r = wheelOverlay.getBoundingClientRect();
  lastWheelAngle = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
});
wheelOverlay.addEventListener('pointermove', (e) => {
  if (e.pointerId !== wheelPointer) return;
  const r = wheelOverlay.getBoundingClientRect();
  const curAngle = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  let delta = curAngle - lastWheelAngle;
  if (delta > Math.PI) delta -= Math.PI * 2;
  if (delta < -Math.PI) delta += Math.PI * 2;
  lastWheelAngle = curAngle;
  state.steerAngle = THREE.MathUtils.clamp(state.steerAngle - delta * 0.24, -maxSteerRad, maxSteerRad);
});
wheelOverlay.addEventListener('pointerup', (e) => { if (e.pointerId === wheelPointer) wheelPointer = null; });

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') keyInput.left = true;
  if (e.code === 'KeyD' || e.code === 'ArrowRight') keyInput.right = true;
  if (e.code === 'KeyW' || e.code === 'ArrowUp') keyInput.gas = true;
  if (e.code === 'KeyS' || e.code === 'ArrowDown') keyInput.brake = true;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keyInput.clutch = true;
  if (['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(e.code)) setGear(e.code.replace('Digit', ''));
  if (e.code === 'KeyN') setGear('N');
  if (e.code === 'KeyR') setGear('R');
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') keyInput.left = false;
  if (e.code === 'KeyD' || e.code === 'ArrowRight') keyInput.right = false;
  if (e.code === 'KeyW' || e.code === 'ArrowUp') keyInput.gas = false;
  if (e.code === 'KeyS' || e.code === 'ArrowDown') keyInput.brake = false;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keyInput.clutch = false;
});

let tempHintTimer = 0;
let tempHintText = '';
let tempHintWarn = false;

function showTempHint(text, isWarn = false) {
  tempHintText = text;
  tempHintWarn = isWarn;
  tempHintTimer = 2.2;
}

function resetCar() {
  const spec = CAR_SPECS[state.carId];
  Object.assign(state, {
    x: -2.1, z: 55, yaw: 0, vx: 0, vz: 0, steerAngle: 0,
    engineRunning: true, stalled: false, rpm: spec.idleRpm, handbrake: true, gear: 'N'
  });
  topGearEl.textContent = 'N';
  dashGearEl.textContent = 'N';
  gearNodes.forEach((node) => node.classList.toggle('active', node.dataset.gear === 'N'));
  syncEngineAndBrakeButtons();
}

function stallEngine(reason) {
  if (!state.engineRunning) return;
  state.engineRunning = false;
  state.stalled = true;
  state.rpm = 0;
  state.noStallMeters = 0;
  syncEngineAndBrakeButtons();
  showTempHint(reason, true);
}

function stepPhysics(dt) {
  const spec = CAR_SPECS[state.carId];
  state.hitCooldown = Math.max(0, state.hitCooldown - dt);
  tempHintTimer = Math.max(0, tempHintTimer - dt);

  let pedalsChanged = false;
  if (keyInput.clutch) { pedals.clutch = Math.min(1, pedals.clutch + 4.5 * dt); pedalsChanged = true; }
  if (keyInput.brake)  { pedals.brake  = Math.min(1, pedals.brake + 6 * dt);    pedalsChanged = true; }
  if (keyInput.gas)    { pedals.gas    = Math.min(1, pedals.gas + 5.5 * dt);    pedalsChanged = true; }
  if (pedalsChanged) ['clutch', 'brake', 'gas'].forEach(renderPedalVisual);

  if (state.autoDrive) {
    const targetLaneX = state.x > 0.2 ? 2.1 : -2.1;
    const desiredHeading = THREE.MathUtils.clamp((targetLaneX - state.x) * 0.22, -0.24, 0.24);
    const targetSteer = THREE.MathUtils.clamp((desiredHeading - state.yaw) * 1.45, -maxSteerRad * 0.65, maxSteerRad * 0.65);
    state.steerAngle += (targetSteer - state.steerAngle) * Math.min(1, 8 * dt);
  } else {
    const steerSpeed = THREE.MathUtils.degToRad(58);
    if (keyInput.left && !keyInput.right) state.steerAngle = Math.min(maxSteerRad, state.steerAngle + steerSpeed * dt);
    else if (keyInput.right && !keyInput.left) state.steerAngle = Math.max(-maxSteerRad, state.steerAngle - steerSpeed * dt);
  }

  const wheelVisualRot = (state.steerAngle / maxSteerRad) * THREE.MathUtils.degToRad(380);
  cabinWheelPivot.rotation.z = wheelVisualRot;
  wheelOverlay.style.transform = `rotate(${-THREE.MathUtils.radToDeg(wheelVisualRot)}deg)`;

  const clutchPos = pedals.clutch;
  let engagement = 0;
  if (clutchPos <= 0.30) engagement = 1;
  else if (clutchPos < 0.60) {
    const t = (0.60 - clutchPos) / 0.30;
    engagement = t * t * (3 - 2 * t);
  }

  const totalRatio = (spec.gears[state.gear] || 0) * spec.finalDrive;
  const fwdX = -Math.sin(state.yaw);
  const fwdZ = -Math.cos(state.yaw);
  const rightX = Math.cos(state.yaw);
  const rightZ = -Math.sin(state.yaw);

  let vForward = state.vx * fwdX + state.vz * fwdZ;
  let vLateral = state.vx * rightX + state.vz * rightZ;

  const throttle = pedals.gas;
  const totalBrake = Math.max(pedals.brake, state.handbrake ? 0.92 : 0);

  const subSteps = 4;
  const subDt = dt / subSteps;
  let engineOmega = (state.rpm * TWO_PI) / 60;
  const transOmega = totalRatio !== 0 ? (vForward / spec.wheelRadius) * totalRatio : engineOmega;
  let wheelDriveTorque = 0;

  for (let s = 0; s < subSteps; s++) {
    const curRpm = (engineOmega * 60) / TWO_PI;
    let engineTorque = 0;
    if (state.engineRunning) {
      const maxTorque = sampleTorqueCurve(spec.torqueCurve, curRpm);
      const idleDeficit = THREE.MathUtils.clamp((spec.idleRpm - curRpm) / 260, 0, 1.35);
      const effectiveGas = Math.min(1, Math.max(throttle, idleDeficit * 0.42));
      engineTorque = maxTorque * effectiveGas * (curRpm > spec.redlineRpm ? 0 : 1);
      engineTorque -= (curRpm / spec.redlineRpm) * 26 * (1 - effectiveGas * 0.7);
    } else {
      engineTorque = -Math.sign(engineOmega) * 32;
    }

    let clutchTorque = 0;
    if (totalRatio !== 0 && engagement > 0.001) {
      const maxCap = spec.maxClutchTorque * engagement;
      clutchTorque = THREE.MathUtils.clamp((engineOmega - transOmega) * 16.0 * engagement, -maxCap, maxCap);
    }

    engineOmega = Math.max(0, engineOmega + ((engineTorque - clutchTorque) / spec.flywheelInertia) * subDt);
    if (totalRatio !== 0) wheelDriveTorque += (clutchTorque * totalRatio * 0.91) / subSteps;
  }

  state.rpm = (engineOmega * 60) / TWO_PI;
  if (state.engineRunning && state.rpm < spec.stallRpm) {
    stallEngine('Двигатель заглох под нагрузкой сцепления!');
  }

  const driveForce = wheelDriveTorque / spec.wheelRadius;
  const rollingRes = 0.014 * spec.mass * 9.81 * Math.tanh(vForward * 4);
  const aeroDrag = 0.5 * 1.225 * spec.dragArea * vForward * Math.abs(vForward);
  const brakeForce = totalBrake * spec.mass * 8.6;

  let netForce = driveForce - rollingRes - aeroDrag;
  if (Math.abs(vForward) > 0.04) netForce -= Math.sign(vForward) * brakeForce;
  else if (brakeForce > Math.abs(driveForce)) { vForward = 0; netForce = 0; }

  vForward += (netForce / spec.mass) * dt;
  if (Math.abs(vForward) < 0.015 && Math.abs(driveForce) < rollingRes + brakeForce) vForward = 0;
  vLateral -= vLateral * Math.min(1, 11 * dt);

  if (Math.abs(vForward) > 0.05 && Math.abs(state.steerAngle) > 0.001) {
    state.yaw += ((vForward / spec.wheelbase) * Math.tan(state.steerAngle)) * dt;
  }

  const newFwdX = -Math.sin(state.yaw);
  const newFwdZ = -Math.cos(state.yaw);
  const newRightX = Math.cos(state.yaw);
  const newRightZ = -Math.sin(state.yaw);

  const prevX = state.x;
  const prevZ = state.z;
  state.vx = newFwdX * vForward + newRightX * vLateral;
  state.vz = newFwdZ * vForward + newRightZ * vLateral;
  state.x += state.vx * dt;
  state.z += state.vz * dt;

  const halfRoadLimit = roadWidth / 2 - spec.width * 0.45;
  if (Math.abs(state.x) > halfRoadLimit + 2.4) {
    state.x = Math.sign(state.x) * (halfRoadLimit + 2.4);
    state.vx *= -0.15;
    if (state.hitCooldown <= 0) {
      state.hitCooldown = 0.25;
      hitBorderEl.classList.add('active');
      setTimeout(() => hitBorderEl.classList.remove('active'), 150);
    }
  }

  const stepDist = Math.hypot(state.x - prevX, state.z - prevZ);
  state.totalMeters += stepDist;
  if (state.engineRunning) state.noStallMeters += stepDist;

  if (state.z < -175) state.z += 340;
  if (state.z > 175) state.z -= 340;

  car.position.set(state.x, 0, state.z);
  car.rotation.y = state.yaw;

  // Посадка водителя: ниже и левее, видна приборка, руль и капот
  cabinCam.position.set(state.x - 0.38 * rightX, 1.18, state.z - 0.38 * rightZ + 0.08 * newFwdZ);
  cabinCam.lookAt(state.x - 0.38 * rightX + newFwdX * 22, 0.98, state.z - 0.38 * rightZ + newFwdZ * 22);

  rearCam.position.set(state.x, 1.32, state.z);
  rearCam.lookAt(state.x - newFwdX * 30, 1.05, state.z - newFwdZ * 30);

  const leftMirPos = new THREE.Vector3(state.x - 0.96 * rightX + 0.45 * newFwdX, 1.02, state.z - 0.96 * rightZ + 0.45 * newFwdZ);
  leftCam.position.copy(leftMirPos);
  leftCam.lookAt(leftMirPos.x - newFwdX * 28 - rightX * 3.0, 0.88, leftMirPos.z - newFwdZ * 28 - rightZ * 3.0);

  const speedMs = Math.hypot(state.vx, state.vz);
  const speedDisplay = Math.round(state.unit === 'mph' ? speedMs * 2.23694 : speedMs * 3.6);
  topSpeedEl.textContent = speedDisplay;
  dashSpeedEl.textContent = speedDisplay;

  const rpmInt = Math.round(state.rpm);
  dashRpmTxtEl.textContent = `${rpmInt} об/м`;
  dashRpmFillEl.style.width = `${Math.min(100, (rpmInt / spec.redlineRpm) * 100)}%`;
  dashRpmFillEl.style.background = rpmInt > spec.redlineRpm * 0.85 ? '#ef4444' : '#22c55e';

  statDistEl.textContent = `${(state.totalMeters / 1000).toFixed(1)} км`;
  statNoStallEl.textContent = `Без заглохания ${(state.noStallMeters / 1000).toFixed(1)} / 10.0 км`;

  updateEngineAudio(state.rpm, throttle, engagement, state.engineRunning, state.carId);

  if (tempHintTimer > 0) {
    hintTextEl.textContent = tempHintText;
    hintTextEl.classList.toggle('warn', tempHintWarn);
  } else {
    hintTextEl.classList.remove('warn');
    if (!state.engineRunning) {
      hintTextEl.textContent = 'Мотор заглушен — выжми сцепление (или N) и нажми START';
      hintTextEl.classList.add('warn');
    } else if (state.handbrake) {
      hintTextEl.textContent = 'Сними ручник (P), выжми сцепление и включи 1-ю передачу';
    } else if (state.gear === 'N') {
      hintTextEl.textContent = 'Выжми сцепление и включи 1-ю передачу';
    } else {
      hintTextEl.textContent = `${spec.name} · Передача ${state.gear}${state.autoDrive ? ' · АВТО' : ''}`;
    }
  }
}

let lastTime = performance.now();
function animate(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  stepPhysics(dt);
  renderer.render(scene, cabinCam);
  rearRenderer.render(scene, rearCam);
  leftRenderer.render(scene, leftCam);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  cabinCam.aspect = window.innerWidth / window.innerHeight;
  cabinCam.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  syncMirrorSizes();
  ['clutch', 'brake', 'gas'].forEach(renderPedalVisual);
});
