import * as THREE from 'three';

// --- Рендереры: основной вид + салонное и левое зеркала ---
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

// --- Web Audio: 2 разных звука двигателя (ВАЗ-2107 и ВАЗ-2114) ---
const engineAudio = {
  ctx: null,
  osc1: null,
  osc2: null,
  filter: null,
  gain: null,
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
  const osc1 = ctx.createOscillator();
  const osc2 = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();

  osc1.type = 'sawtooth';
  osc2.type = 'triangle';
  filter.type = 'lowpass';
  filter.frequency.value = 260;
  gain.gain.value = 0.0001;

  osc1.connect(filter);
  osc2.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  osc1.start();
  osc2.start();

  engineAudio.ctx = ctx;
  engineAudio.osc1 = osc1;
  engineAudio.osc2 = osc2;
  engineAudio.filter = filter;
  engineAudio.gain = gain;
}

function updateEngineAudio(rpm, gas, running, carId) {
  if (!engineAudio.ctx || !engineAudio.gain) return;
  const now = engineAudio.ctx.currentTime;

  if (!engineAudio.enabled || !running || rpm <= 20) {
    engineAudio.gain.gain.setTargetAtTime(0.0001, now, 0.06);
    return;
  }

  const normRpm = THREE.MathUtils.clamp((rpm - 750) / 5750, 0, 1.2);
  // ВАЗ-2107: более низкий, басовитый тембр; ВАЗ-2114: чуть более высокий и собранный тон
  const is2107 = carId === 'vaz2107';
  const baseFreq = is2107
    ? 34 + normRpm * 112 + gas * 14
    : 42 + normRpm * 138 + gas * 18;

  const harmonicMult = is2107 ? 1.5 : 2.0;

  engineAudio.osc1.frequency.setTargetAtTime(baseFreq, now, 0.04);
  engineAudio.osc2.frequency.setTargetAtTime(baseFreq * harmonicMult, now, 0.04);

  const cutoff = is2107
    ? 190 + normRpm * 520 + gas * 280
    : 260 + normRpm * 690 + gas * 360;
  engineAudio.filter.frequency.setTargetAtTime(cutoff, now, 0.05);

  const targetVol = is2107
    ? 0.045 + normRpm * 0.04 + gas * 0.045
    : 0.036 + normRpm * 0.036 + gas * 0.04;
  engineAudio.gain.gain.setTargetAtTime(targetVol, now, 0.05);
}

// --- Сцена и свет ---
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x7dd3fc);
scene.fog = new THREE.Fog(0xbae6fd, 75, 270);

const hemiLight = new THREE.HemisphereLight(0xf0f9ff, 0x3f6212, 1.15);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.45);
sunLight.position.set(45, 70, 35);
sunLight.castShadow = true;
scene.add(sunLight);

// Камеры
const cabinCam = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 320);
const rearCam = new THREE.PerspectiveCamera(52, 152 / 46, 0.2, 190);
const leftCam = new THREE.PerspectiveCamera(54, 110 / 60, 0.2, 190);

// --- Чистая дорога, разметка, обочина и деревья (без трафика и конусов) ---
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
    const poleX = side * (roadWidth / 2 + 2.2);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.2, 8), poleMat);
    pole.position.set(poleX, 2.6, z);
    worldGroup.add(pole);

    const treeX = side * (roadWidth / 2 + 7.5 + (Math.abs(z) % 5));
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.32, 2.4, 8), trunkMat);
    trunk.position.y = 1.2;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.9, 1), leavesMat);
    crown.position.y = 3.3;
    tree.add(trunk, crown);
    tree.position.set(treeX, 0, z + 8);
    worldGroup.add(tree);
    sceneryTrees.push(tree);
  }
}

// --- 3D-автомобили: ВАЗ-2107 и ВАЗ-2114 с отчётливой мордой/капотом и рулём ---
const car = new THREE.Group();
scene.add(car);

const bodyPaintMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.25, roughness: 0.35 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.8, roughness: 0.2 });
const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.7 });
const lampMat = new THREE.MeshStandardMaterial({ color: 0xfef9c3, emissive: 0xfef08a, emissiveIntensity: 0.35, roughness: 0.2 });

// Группа морды для ВАЗ-2107: прямой капот, вертикальная хромированная решётка, квадратные фары
const front2107Group = new THREE.Group();
const hood2107 = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.12, 1.38), bodyPaintMat);
hood2107.position.set(0, 0.86, -1.36);
const grilleFrame2107 = new THREE.Mesh(new THREE.BoxGeometry(1.30, 0.30, 0.10), chromeMat);
grilleFrame2107.position.set(0, 0.74, -2.02);
front2107Group.add(hood2107, grilleFrame2107);
for (const x of [-0.45, -0.15, 0.15, 0.45]) {
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.26, 0.12), darkTrimMat);
  bar.position.set(x, 0.74, -2.03);
  front2107Group.add(bar);
}
const bumper2107 = new THREE.Mesh(new THREE.BoxGeometry(1.80, 0.16, 0.24), darkTrimMat);
bumper2107.position.set(0, 0.48, -2.06);
const headL2107 = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.08), lampMat);
headL2107.position.set(-0.58, 0.78, -2.01);
const headR2107 = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.26, 0.08), lampMat);
headR2107.position.set(0.58, 0.78, -2.01);
front2107Group.add(bumper2107, headL2107, headR2107);
car.add(front2107Group);

// Группа морды для ВАЗ-2114: скошенный капот, «клюв», узкая наклонная оптика, цельный бампер
const front2114Group = new THREE.Group();
const hood2114 = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.10, 1.36), bodyPaintMat);
hood2114.position.set(0, 0.80, -1.35);
hood2114.rotation.x = 0.10;
const nose2114 = new THREE.Mesh(new THREE.BoxGeometry(1.50, 0.14, 0.36), bodyPaintMat);
nose2114.position.set(0, 0.66, -1.98);
nose2114.rotation.x = 0.28;
const bumper2114 = new THREE.Mesh(new THREE.BoxGeometry(1.70, 0.12, 0.30), bodyPaintMat);
bumper2114.position.set(0, 0.46, -2.04);
const headL2114 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.08), lampMat);
headL2114.position.set(-0.58, 0.74, -1.94);
headL2114.rotation.y = 0.25;
const headR2114 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.09, 0.08), lampMat);
headR2114.position.set(0.58, 0.74, -1.94);
headR2114.rotation.y = -0.25;
front2114Group.add(hood2114, nose2114, bumper2114, headL2114, headR2114);
car.add(front2114Group);

// Торпедо и стойки салона
const dashMat = new THREE.MeshStandardMaterial({ color: 0x1e242b, roughness: 0.82 });
const dashBoard = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.30, 0.46), dashMat);
dashBoard.position.set(0, 0.86, -0.78);
car.add(dashBoard);

const pillarMat = new THREE.MeshStandardMaterial({ color: 0x14181f, roughness: 0.75 });
const leftPillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), pillarMat);
leftPillar.position.set(-0.78, 1.28, -0.58);
leftPillar.rotation.x = -0.36;
leftPillar.rotation.z = -0.08;
car.add(leftPillar);

const rightPillar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), pillarMat);
rightPillar.position.set(0.78, 1.28, -0.58);
rightPillar.rotation.x = -0.36;
rightPillar.rotation.z = 0.08;
car.add(rightPillar);

const roofHeader = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.12, 0.24), pillarMat);
roofHeader.position.set(0, 1.56, -0.44);
car.add(roofHeader);

// Рулевое колесо в салоне (без пересечения с приборкой)
const cabinWheelPivot = new THREE.Group();
cabinWheelPivot.position.set(-0.36, 1.05, -0.30);
cabinWheelPivot.rotation.x = -0.32;
car.add(cabinWheelPivot);

const rimMesh = new THREE.Mesh(
  new THREE.TorusGeometry(0.165, 0.02, 10, 28),
  new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.6 })
);
cabinWheelPivot.add(rimMesh);

const spokeMesh = new THREE.Mesh(
  new THREE.BoxGeometry(0.31, 0.028, 0.02),
  new THREE.MeshStandardMaterial({ color: 0x262c36, roughness: 0.5 })
);
cabinWheelPivot.add(spokeMesh);

const yellowTopMark = new THREE.Mesh(
  new THREE.BoxGeometry(0.018, 0.042, 0.042),
  new THREE.MeshBasicMaterial({ color: 0xfacc15 })
);
yellowTopMark.position.set(0, 0.165, 0);
cabinWheelPivot.add(yellowTopMark);

function applyCarModel(carId) {
  const is2107 = carId === 'vaz2107';
  front2107Group.visible = is2107;
  front2114Group.visible = !is2107;
  bodyPaintMat.color.setHex(is2107 ? 0xe2e8f0 : 0x93c5fd);
}

// --- Физические константы и состояние ---
const carWidth = 1.86;
const carLength = 4.22;
const wheelbase = 2.55;
const wheelRadius = 0.33;
const maxSteerRad = THREE.MathUtils.degToRad(34);

const gearRatios = {
  'R': -13.2,
  'N': 0,
  '1': 13.8,
  '2': 8.6,
  '3': 5.9,
  '4': 4.3,
  '5': 3.2
};

const state = {
  carId: 'vaz2107',
  x: -2.1,
  z: 55,
  yaw: 0,
  vx: 0,
  vz: 0,
  steerAngle: 0, // + влево, - вправо (без автовозврата)
  gear: 'N',
  engineRunning: true,
  stalled: false,
  rpm: 850,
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

// pedals[key]: 0.0 = отпущена, 1.0 = полностью нажата вверх по шкале
const pedals = {
  clutch: 0,
  brake: 0,
  gas: 0
};

const keyInput = {
  left: false,
  right: false,
  clutch: false,
  brake: false,
  gas: false
};

// --- UI-элементы ---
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

// --- Главный экран: выбор машины, локации, погоды, управления и единиц ---
const homeDraft = {
  carId: 'vaz2107',
  track: 'range',
  weather: 'clear-day',
  auto: 'manual',
  unit: 'kmh'
};

const trackNames = {
  range: 'Автодром',
  highway: 'Трасса',
  country: 'Сельская дорога'
};

const carNames = {
  vaz2107: 'ВАЗ-2107',
  vaz2114: 'ВАЗ-2114'
};

function refreshHomeLabel() {
  homeSelectedLabelEl.textContent = `Выбрано: ${carNames[homeDraft.carId]} · ${trackNames[homeDraft.track]}`;
}

document.querySelectorAll('#home-car-grid .car-card').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#home-car-grid .car-card').forEach((b) => b.classList.remove('selected'));
    btn.classList.add('selected');
    homeDraft.carId = btn.dataset.car;
    applyCarModel(homeDraft.carId);
    refreshHomeLabel();
  });
});

document.querySelectorAll('#home-track-grid .pick-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#home-track-grid .pick-btn').forEach((b) => b.classList.remove('selected'));
    btn.classList.add('selected');
    homeDraft.track = btn.dataset.track;
    refreshHomeLabel();
  });
});

document.querySelectorAll('#home-weather-grid .pick-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#home-weather-grid .pick-btn').forEach((b) => b.classList.remove('selected'));
    btn.classList.add('selected');
    homeDraft.weather = btn.dataset.weather;
  });
});

document.querySelectorAll('#home-auto-grid .pick-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#home-auto-grid .pick-btn').forEach((b) => b.classList.remove('selected'));
    btn.classList.add('selected');
    homeDraft.auto = btn.dataset.auto;
  });
});

document.querySelectorAll('#home-unit-grid .pick-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#home-unit-grid .pick-btn').forEach((b) => b.classList.remove('selected'));
    btn.classList.add('selected');
    homeDraft.unit = btn.dataset.unit;
  });
});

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
  } else if (state.weather === 'night') {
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
  } else if (state.track === 'country') {
    grassMat.color.setHex(0x65a30d);
    roadMat.color.setHex(0x373c44);
    sceneryTrees.forEach((t) => { t.visible = true; });
  }

  topUnitEl.textContent = state.unit === 'mph' ? 'mph' : 'км/ч';
  statCarEl.textContent = carNames[state.carId];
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

// --- Подвижные педали: заливка + накладка-педаль двигаются по высоте шкалы ---
const pedalUI = {
  clutch: {
    track: document.querySelector('#pedal-clutch .pedal-track'),
    fill: document.getElementById('fill-clutch'),
    cap: document.getElementById('cap-clutch')
  },
  brake: {
    track: document.querySelector('#pedal-brake .pedal-track'),
    fill: document.getElementById('fill-brake'),
    cap: document.getElementById('cap-brake')
  },
  gas: {
    track: document.querySelector('#pedal-gas .pedal-track'),
    fill: document.getElementById('fill-gas'),
    cap: document.getElementById('cap-gas')
  }
};

function renderPedalVisual(key) {
  const val = THREE.MathUtils.clamp(pedals[key], 0, 1);
  const ui = pedalUI[key];
  ui.fill.style.height = `${Math.round(val * 100)}%`;
  const trackH = ui.track.clientHeight || 160;
  const capH = ui.cap.offsetHeight || 28;
  const travel = Math.max(0, trackH - capH - 4);
  ui.cap.style.bottom = `${Math.round(2 + val * travel)}px`;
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

  function updateFromEvent(e) {
    const rect = track.getBoundingClientRect();
    const rel = 1 - (e.clientY - rect.top) / rect.height;
    setPedalValue(pedalKey, rel);
  }

  box.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    activePointer = e.pointerId;
    box.setPointerCapture(e.pointerId);
    updateFromEvent(e);
  });

  box.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointer) return;
    updateFromEvent(e);
  });

  const release = (e) => {
    if (e.pointerId !== activePointer) return;
    activePointer = null;
    setPedalValue(pedalKey, 0);
  };

  box.addEventListener('pointerup', release);
  box.addEventListener('pointercancel', release);
}

bindVerticalPedal('pedal-clutch', 'clutch');
bindVerticalPedal('pedal-brake', 'brake');
bindVerticalPedal('pedal-gas', 'gas');
['clutch', 'brake', 'gas'].forEach(renderPedalVisual);

// --- H-образная КПП ---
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
  for (const node of gearNodes) {
    node.classList.toggle('active', node.dataset.gear === newGear);
  }
}

function pickNearestGearNode(clientX, clientY) {
  let bestGear = null;
  let bestDist = 42;
  for (const node of gearNodes) {
    const r = node.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const d = Math.hypot(clientX - cx, clientY - cy);
    if (d < bestDist) {
      bestDist = d;
      bestGear = node.dataset.gear;
    }
  }
  if (bestGear) setGear(bestGear);
}

let shifterPointer = null;
hShifter.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  shifterPointer = e.pointerId;
  hShifter.setPointerCapture(e.pointerId);
  pickNearestGearNode(e.clientX, e.clientY);
});
hShifter.addEventListener('pointermove', (e) => {
  if (e.pointerId !== shifterPointer) return;
  pickNearestGearNode(e.clientX, e.clientY);
});
hShifter.addEventListener('pointerup', (e) => {
  if (e.pointerId === shifterPointer) shifterPointer = null;
});

// --- Кнопки верхней панели ---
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
  if (state.engineRunning) {
    state.engineRunning = false;
    state.rpm = 0;
  } else {
    if (state.gear === 'N' || pedals.clutch > 0.55) {
      state.engineRunning = true;
      state.stalled = false;
      state.rpm = 950;
    } else {
      showTempHint('Для запуска выжми сцепление или поставь N', true);
    }
  }
  syncEngineAndBrakeButtons();
});

btnHandbrakeEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  state.handbrake = !state.handbrake;
  syncEngineAndBrakeButtons();
});

btnAutoDriveEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  state.autoDrive = !state.autoDrive;
  syncEngineAndBrakeButtons();
  showTempHint(
    state.autoDrive
      ? 'Автоуправление включено: машина сама удерживает полосу'
      : 'Автоуправление выключено: руль без автовозврата'
  );
});

btnSoundEl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  initEngineAudio();
  engineAudio.enabled = !engineAudio.enabled;
  syncEngineAndBrakeButtons();
});

document.getElementById('btn-reset').addEventListener('pointerdown', (e) => {
  e.preventDefault();
  resetCar();
});

// Переключение между кнопками руля и круглым рулём (оба БЕЗ автовозврата)
const steerButtonsWrap = document.getElementById('steer-buttons');
const wheelOverlay = document.getElementById('wheel-overlay');
const btnSteerMode = document.getElementById('btn-steer-mode');

btnSteerMode.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  state.steerMode = state.steerMode === 'buttons' ? 'wheel' : 'buttons';
  if (state.steerMode === 'wheel') {
    steerButtonsWrap.style.display = 'none';
    wheelOverlay.classList.add('visible');
    btnSteerMode.textContent = '⚙ РУЛЬ';
  } else {
    steerButtonsWrap.style.display = 'flex';
    wheelOverlay.classList.remove('visible');
    btnSteerMode.textContent = '⚙ КНОПКИ';
  }
});

function bindHoldBtn(id, key) {
  const el = document.getElementById(id);
  const down = (e) => { e.preventDefault(); initEngineAudio(); keyInput[key] = true; el.classList.add('pressed'); };
  const up = (e) => { e.preventDefault(); keyInput[key] = false; el.classList.remove('pressed'); };
  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', up);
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
  // Поворот пальца против часовой стрелки (delta < 0) -> влево (+steerAngle)
  state.steerAngle = THREE.MathUtils.clamp(state.steerAngle - delta * 0.24, -maxSteerRad, maxSteerRad);
});

wheelOverlay.addEventListener('pointerup', (e) => {
  if (e.pointerId === wheelPointer) wheelPointer = null;
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyA' || e.code === 'ArrowLeft') keyInput.left = true;
  if (e.code === 'KeyD' || e.code === 'ArrowRight') keyInput.right = true;
  if (e.code === 'KeyW' || e.code === 'ArrowUp') keyInput.gas = true;
  if (e.code === 'KeyS' || e.code === 'ArrowDown') keyInput.brake = true;
  if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') keyInput.clutch = true;
  if (['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].includes(e.code)) {
    setGear(e.code.replace('Digit', ''));
  }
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

// --- Подсказки и сброс ---
let tempHintTimer = 0;
let tempHintText = '';
let tempHintWarn = false;

function showTempHint(text, isWarn = false) {
  tempHintText = text;
  tempHintWarn = isWarn;
  tempHintTimer = 2.2;
}

function resetCar() {
  state.x = -2.1;
  state.z = 55;
  state.yaw = 0;
  state.vx = 0;
  state.vz = 0;
  state.steerAngle = 0;
  state.engineRunning = true;
  state.stalled = false;
  state.rpm = 850;
  state.handbrake = true;
  state.gear = 'N';
  topGearEl.textContent = 'N';
  dashGearEl.textContent = 'N';
  for (const node of gearNodes) {
    node.classList.toggle('active', node.dataset.gear === 'N');
  }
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

// --- Главный шаг физики ---
function stepPhysics(dt) {
  state.hitCooldown = Math.max(0, state.hitCooldown - dt);
  tempHintTimer = Math.max(0, tempHintTimer - dt);

  let pedalsChanged = false;
  if (keyInput.clutch) { pedals.clutch = Math.min(1, pedals.clutch + 4.5 * dt); pedalsChanged = true; }
  if (keyInput.brake)  { pedals.brake  = Math.min(1, pedals.brake + 6 * dt);    pedalsChanged = true; }
  if (keyInput.gas)    { pedals.gas    = Math.min(1, pedals.gas + 5.5 * dt);    pedalsChanged = true; }
  if (pedalsChanged) {
    ['clutch', 'brake', 'gas'].forEach(renderPedalVisual);
  }

  // 1. Руление: влево = +steerAngle, вправо = -steerAngle (без автовозврата)
  if (state.autoDrive) {
    const targetLaneX = state.x > 0.2 ? 2.1 : -2.1;
    const xErr = targetLaneX - state.x;
    const desiredHeading = THREE.MathUtils.clamp(xErr * 0.22, -0.24, 0.24);
    const headingErr = desiredHeading - state.yaw;
    const targetSteer = THREE.MathUtils.clamp(headingErr * 1.45, -maxSteerRad * 0.65, maxSteerRad * 0.65);
    state.steerAngle += (targetSteer - state.steerAngle) * Math.min(1, 8 * dt);
  } else {
    const steerSpeed = THREE.MathUtils.degToRad(58);
    if (keyInput.left && !keyInput.right) {
      state.steerAngle = Math.min(maxSteerRad, state.steerAngle + steerSpeed * dt);
    } else if (keyInput.right && !keyInput.left) {
      state.steerAngle = Math.max(-maxSteerRad, state.steerAngle - steerSpeed * dt);
    }
  }

  // Визуальный угол руля в салоне и оверлея совпадает с направлением поворота
  const wheelVisualRot = (state.steerAngle / maxSteerRad) * THREE.MathUtils.degToRad(380);
  cabinWheelPivot.rotation.z = wheelVisualRot;
  wheelOverlay.style.transform = `rotate(${-THREE.MathUtils.radToDeg(wheelVisualRot)}deg)`;

  // 2. Сцепление и жёлтая зона схватывания (0.30..0.60)
  const clutchPos = pedals.clutch;
  let engagement = 0;
  if (clutchPos >= 0.60) {
    engagement = 0;
  } else if (clutchPos <= 0.30) {
    engagement = 1;
  } else {
    engagement = (0.60 - clutchPos) / (0.60 - 0.30);
  }

  const ratio = gearRatios[state.gear] || 0;
  const fwdX = -Math.sin(state.yaw);
  const fwdZ = -Math.cos(state.yaw);
  const rightX = Math.cos(state.yaw);
  const rightZ = -Math.sin(state.yaw);

  let vForward = state.vx * fwdX + state.vz * fwdZ;
  let vLateral = state.vx * rightX + state.vz * rightZ;

  const throttle = pedals.gas;
  const totalBrake = Math.max(pedals.brake, state.handbrake ? 0.92 : 0);

  // 3. Обороты и заглохание
  if (!state.engineRunning) {
    state.rpm = Math.max(0, state.rpm - 2200 * dt);
  } else {
    const wheelRpm = (vForward / (2 * Math.PI * wheelRadius)) * 60 * ratio;
    const freeRpmTarget = 850 + throttle * 5400;

    if (ratio === 0 || engagement < 0.04) {
      state.rpm += (freeRpmTarget - state.rpm) * Math.min(1, 8.5 * dt);
    } else {
      const coupledRpm = Math.max(480, Math.abs(wheelRpm) + throttle * 2000 * (1 - engagement * 0.55));
      state.rpm += (coupledRpm - state.rpm) * Math.min(1, (3.5 + engagement * 9) * dt);

      if (!state.handbrake && Math.abs(vForward) < 0.25 && engagement > 0.82 && throttle < 0.15) {
        stallEngine('Двигатель заглох! Выжимай сцепление при остановке');
      }
    }
  }

  // 4. Тяга двигателя
  let driveForce = 0;
  if (state.engineRunning && ratio !== 0 && engagement > 0.02) {
    const torqueCurve = state.rpm > 780 ? Math.min(1.2, 0.65 + (state.rpm - 780) / 3800) : 0.45;
    const effectiveThrottle = Math.max(throttle, 0.22);
    driveForce = Math.sign(ratio) * effectiveThrottle * engagement * torqueCurve * Math.abs(ratio) * 245;
  }

  const brakeDecel = (totalBrake * 9600) / 1350;
  if (Math.abs(vForward) > 0.12) {
    vForward -= Math.sign(vForward) * brakeDecel * dt;
  } else if (totalBrake > 0.1 && Math.abs(driveForce) < 1200) {
    vForward = 0;
  }

  vForward -= vForward * (0.20 + Math.abs(vForward) * 0.01) * dt;
  vForward += (driveForce / 1350) * dt;
  vLateral -= vLateral * Math.min(1, 10 * dt);

  // При +steerAngle (влево) yaw увеличивается (+yaw), что поворачивает нос машины влево (-X)
  if (Math.abs(vForward) > 0.06 && Math.abs(state.steerAngle) > 0.001) {
    const turnRate = (vForward / wheelbase) * Math.tan(state.steerAngle);
    state.yaw += turnRate * dt;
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

  // Контроль габаритов по краям дороги / обочины
  const halfRoadLimit = roadWidth / 2 - carWidth * 0.45;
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
  if (state.engineRunning) {
    state.noStallMeters += stepDist;
  }

  if (state.z < -175) state.z += 340;
  if (state.z > 175) state.z -= 340;

  car.position.set(state.x, 0, state.z);
  car.rotation.y = state.yaw;

  // Камера водителя: виден руль, приборка и морда капота впереди
  cabinCam.position.set(
    state.x - 0.36 * rightX - 0.02 * newFwdX,
    1.34,
    state.z - 0.36 * rightZ - 0.02 * newFwdZ
  );
  cabinCam.lookAt(
    state.x - 0.36 * rightX + newFwdX * 22,
    1.04,
    state.z - 0.36 * rightZ + newFwdZ * 22
  );

  rearCam.position.set(state.x, 1.44, state.z);
  rearCam.lookAt(state.x - newFwdX * 30, 1.15, state.z - newFwdZ * 30);

  const leftMirPos = new THREE.Vector3(
    state.x - 1.02 * rightX + 0.45 * newFwdX,
    1.08,
    state.z - 1.02 * rightZ + 0.45 * newFwdZ
  );
  leftCam.position.copy(leftMirPos);
  leftCam.lookAt(
    leftMirPos.x - newFwdX * 28 - rightX * 3.0,
    0.92,
    leftMirPos.z - newFwdZ * 28 - rightZ * 3.0
  );

  const speedMs = Math.hypot(state.vx, state.vz);
  const speedDisplay = Math.round(state.unit === 'mph' ? speedMs * 2.23694 : speedMs * 3.6);
  topSpeedEl.textContent = speedDisplay;
  dashSpeedEl.textContent = speedDisplay;

  const rpmInt = Math.round(state.rpm);
  dashRpmTxtEl.textContent = `${rpmInt} об/м`;
  dashRpmFillEl.style.width = `${Math.min(100, (rpmInt / 6500) * 100)}%`;
  dashRpmFillEl.style.background = rpmInt > 5200 ? '#ef4444' : '#22c55e';

  statDistEl.textContent = `${(state.totalMeters / 1000).toFixed(1)} км`;
  statNoStallEl.textContent = `Без заглохания ${(state.noStallMeters / 1000).toFixed(1)} / 10.0 км`;

  updateEngineAudio(state.rpm, throttle, state.engineRunning, state.carId);
  updateContextHint(Math.round(speedMs * 3.6));
}

function updateContextHint(speedKmh) {
  if (tempHintTimer > 0) {
    hintTextEl.textContent = tempHintText;
    hintTextEl.classList.toggle('warn', tempHintWarn);
    return;
  }
  hintTextEl.classList.remove('warn');

  if (!state.engineRunning) {
    hintTextEl.textContent = 'Мотор заглушен — выжми сцепление (или N) и нажми START';
    hintTextEl.classList.add('warn');
  } else if (state.handbrake) {
    hintTextEl.textContent = 'Сними ручник (P), выжми сцепление и включи 1-ю передачу';
  } else if (state.gear === 'N') {
    hintTextEl.textContent = 'Выжми сцепление и включи 1-ю передачу';
  } else if (speedKmh < 3 && pedals.clutch > 0.6) {
    hintTextEl.textContent = 'Дай газа и плавно отпускай сцепление в жёлтую зону';
  } else if (speedKmh < 8 && pedals.clutch >= 0.30 && pedals.clutch <= 0.60) {
    hintTextEl.textContent = 'Зона схватывания! Добавляй газ и отпускай сцепление';
  } else {
    hintTextEl.textContent = `${carNames[state.carId]} · Передача ${state.gear}${state.autoDrive ? ' · АВТО' : ''}`;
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