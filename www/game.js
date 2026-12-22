import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildCabin } from './cabin.js';
import { initEngineAudio, updateEngineAudio, setEngineSoundEnabled, getEngineAudio } from './engine-audio.js';

const $ = (id) => document.getElementById(id);
const on = (el, ev, fn) => { if (el) el.addEventListener(ev, fn); };
const setText = (el, t) => { if (el) el.textContent = t; };
const setClass = (el, cls, v) => { if (el) el.classList.toggle(cls, v); };

// ---------- НАСТРОЙКИ (localStorage) ----------
const SETTINGS_KEY = 'vaz2107_settings_v1';
const DEFAULT_SETTINGS = {
  sound: 'Вкл', units: 'км/ч', steer: 'РУЛЬ', auto: 'Ручное', quality: 'Среднее', trees: 'Вкл'
};
const settings = loadSettings();

function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return { ...DEFAULT_SETTINGS, ...(raw ? JSON.parse(raw) : {}) };
  } catch (e) {
    return { ...DEFAULT_SETTINGS };
  }
}
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* нет доступа к хранилищу */ }
}

// Уровни графики: pixelRatio, туман (ближе/дальше), видны ли зеркала
const QUALITY = {
  'Низкое':  { pixelRatio: 1,   fogNear: 60,  fogFar: 220, mirrors: false },
  'Среднее': { pixelRatio: 1.5, fogNear: 85,  fogFar: 290, mirrors: true  },
  'Высокое': { pixelRatio: 2,   fogNear: 110, fogFar: 340, mirrors: true  }
};
function currentQuality() { return QUALITY[settings.quality] || QUALITY['Среднее']; }

const container = $('scene-container');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, currentQuality().pixelRatio));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;
container.appendChild(renderer.domElement);

const rearCanvas = $('rear-mirror');
const leftCanvas = $('left-mirror');
const rearRenderer = new THREE.WebGLRenderer({ canvas: rearCanvas, antialias: false });
const leftRenderer = new THREE.WebGLRenderer({ canvas: leftCanvas, antialias: false });

function syncMirrorSizes() {
  if (rearCanvas.clientWidth > 0 && rearCanvas.clientHeight > 0) rearRenderer.setSize(rearCanvas.clientWidth, rearCanvas.clientHeight, false);
  if (leftCanvas.clientWidth > 0 && leftCanvas.clientHeight > 0) leftRenderer.setSize(leftCanvas.clientWidth, leftCanvas.clientHeight, false);
}
syncMirrorSizes();

const CAR_SPECS = {
  vaz2107: {
    name: 'ВАЗ-2107', mass: 1135, wheelbase: 2.424, width: 1.62, wheelRadius: 0.281, finalDrive: 4.1,
    gears: { 'R': -3.53, 'N': 0, '1': 3.67, '2': 2.10, '3': 1.36, '4': 1.00, '5': 0.82 },
    idleRpm: 900, stallRpm: 380, redlineRpm: 6000, flywheelInertia: 0.26, maxClutchTorque: 215, dragArea: 0.72,
    torqueCurve: [[400, 48], [900, 74], [1500, 88], [2500, 104], [3750, 116], [4800, 106], [5300, 96], [6000, 72]]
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

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x7dd3fc);
scene.fog = new THREE.Fog(0xbae6fd, 85, 290);
const hemiLight = new THREE.HemisphereLight(0xf0f9ff, 0x3f6212, 1.2);
scene.add(hemiLight);
const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.5);
sunLight.position.set(45, 70, 35);
scene.add(sunLight);

const cabinCam = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.08, 340);
const rearCam = new THREE.PerspectiveCamera(52, 152 / 44, 0.2, 190);
const leftCam = new THREE.PerspectiveCamera(54, 108 / 56, 0.2, 190);

const worldGroup = new THREE.Group();
scene.add(worldGroup);
const grassMat = new THREE.MeshStandardMaterial({ color: 0x4d7c2b, roughness: 0.95 });
const grass = new THREE.Mesh(new THREE.PlaneGeometry(680, 680), grassMat);
grass.rotation.x = -Math.PI / 2; grass.position.y = -0.03; worldGroup.add(grass);

const roadWidth = 9.6, roadLength = 460;
const roadMat = new THREE.MeshStandardMaterial({ color: 0x2b3038, roughness: 0.85 });
const road = new THREE.Mesh(new THREE.PlaneGeometry(roadWidth, roadLength), roadMat);
road.rotation.x = -Math.PI / 2; worldGroup.add(road);

const lineMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
for (const side of [-1, 1]) {
  const edge = new THREE.Mesh(new THREE.PlaneGeometry(0.18, roadLength), lineMat);
  edge.rotation.x = -Math.PI / 2; edge.position.set(side * (roadWidth / 2 - 0.35), 0.01, 0); worldGroup.add(edge);
}
const dashGeo = new THREE.PlaneGeometry(0.16, 3.4);
for (let z = -roadLength / 2 + 6; z < roadLength / 2 - 6; z += 7.5) {
  const d = new THREE.Mesh(dashGeo, lineMat);
  d.rotation.x = -Math.PI / 2; d.position.set(0, 0.01, z); worldGroup.add(d);
}

const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4033, roughness: 0.9 });
const leavesMat = new THREE.MeshStandardMaterial({ color: 0x2f6b24, roughness: 0.85 });
const poleMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.6 });
const sceneryTrees = [];
for (let z = -200; z <= 200; z += 24) {
  for (const side of [-1, 1]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 5.0, 8), poleMat);
    pole.position.set(side * (roadWidth / 2 + 2.4), 2.5, z); worldGroup.add(pole);
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 2.3, 8), trunkMat); trunk.position.y = 1.15;
    const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.8, 1), leavesMat); crown.position.y = 3.2;
    tree.add(trunk, crown); tree.position.set(side * (roadWidth / 2 + 8.0 + (Math.abs(z) % 5)), 0, z + 8);
    worldGroup.add(tree); sceneryTrees.push(tree);
  }
}

const car = new THREE.Group();
scene.add(car);

const cabinWheelPivot = new THREE.Group();
car.add(cabinWheelPivot);

const cabinGroup = buildCabin(cabinWheelPivot);
car.add(cabinGroup);

const maxSteerRad = THREE.MathUtils.degToRad(34);
const TWO_PI = Math.PI * 2;
const state = {
  carId: 'vaz2107', x: -2.1, z: 55, yaw: 0, vx: 0, vz: 0, steerAngle: 0,
  gear: 'N', engineRunning: true, stalled: false, rpm: 900, handbrake: true,
  totalMeters: 0, noStallMeters: 0, hitCooldown: 0,
  autoDrive: false, track: 'range', weather: 'clear-day', unit: 'kmh',
  shiftTimer: 0
};
const pedals = { clutch: 0, brake: 0, gas: 0 };
const keyInput = { left: false, right: false, clutch: false, brake: false, gas: false };

const CLUTCH_BITE_START = 0.30;
const CLUTCH_BITE_END = 0.50;
const CLUTCH_SHIFT_MIN = 0.70;
const SHIFT_PAUSE = 0.4;

const homeScreenEl = $('home-screen');
const statCarEl = $('stat-car'), topGearEl = $('top-gear');
const topSpeedEl = $('top-speed'), topUnitEl = $('top-unit');
const statDistEl = $('stat-dist'), statNoStallEl = $('stat-nostall');
const badgeHandbrakeEl = $('badge-handbrake'), hintTextEl = $('hint-text');
const btnStartEl = $('btn-start'), btnHandbrakeEl = $('btn-handbrake');
const btnAutoDriveEl = $('menu-auto'), btnSoundEl = $('menu-sound');
const btnResetEl = $('menu-reset'), btnSteerModeEl = $('btn-steer-mode');
const btnMoreEl = $('btn-more'), menuExtraEl = $('menu-extra');
const rpmFillEl = $('rpm-fill');
const hitBorderEl = $('hit-border');
const hShifter = $('h-shifter');
const shifterKnob = $('shifter-knob');
const steerButtonsWrap = $('steer-buttons'), wheelOverlay = $('wheel-overlay');

const homeDraft = { carId: 'vaz2107', track: 'range', weather: 'clear-day', auto: 'manual', unit: 'kmh' };
const trackNames = { range: 'Полигон', highway: 'Трасса', country: 'Сельская дорога' };

[['#home-track-grid .pick-btn', 'track'], ['#home-weather-grid .pick-btn', 'weather'], ['#home-auto-grid .pick-btn', 'auto'], ['#home-unit-grid .pick-btn', 'unit']].forEach(([sel, key]) => {
  document.querySelectorAll(sel).forEach((b) => on(b, 'click', () => {
    document.querySelectorAll(sel).forEach((x) => x.classList.remove('selected'));
    b.classList.add('selected'); homeDraft[key] = b.dataset[key];
  }));
});

function applyEnvironmentSettings() {
  const q = currentQuality();
  if (state.weather === 'clear-day') { scene.background.setHex(0x7dd3fc); hemiLight.intensity = 1.2; sunLight.intensity = 1.5; }
  else if (state.weather === 'fog') { scene.background.setHex(0xcbd5e1); hemiLight.intensity = 0.85; sunLight.intensity = 0.75; }
  else { scene.background.setHex(0x0f172a); hemiLight.intensity = 0.45; sunLight.intensity = 0.35; }
  const fogColor = scene.background.getHex();
  const fogNear = state.weather === 'fog' ? 18 : q.fogNear;
  const fogFar = state.weather === 'fog' ? 95 : q.fogFar;
  scene.fog = new THREE.Fog(fogColor, fogNear, fogFar);

  const treesOn = settings.trees !== 'Выкл';
  sceneryTrees.forEach((t, i) => {
    t.visible = treesOn && (state.track === 'range' ? i % 2 === 0 : true);
  });
  rearCanvas.style.display = q.mirrors ? 'block' : 'none';
  leftCanvas.style.display = q.mirrors ? 'block' : 'none';

  const spec = CAR_SPECS.vaz2107;
  setText(topUnitEl, state.unit === 'mph' ? 'mph' : 'км/ч');
  setText(statCarEl, spec.name);
  if (state.engineRunning && state.gear === 'N') state.rpm = spec.idleRpm;
}

// Применить настройки к интерфейсу и игре
function applySettings() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, currentQuality().pixelRatio));
  renderer.setSize(window.innerWidth, window.innerHeight);
  state.unit = settings.units === 'mph' ? 'mph' : 'kmh';
  state.steerMode = settings.steer === 'КНОПКИ' ? 'buttons' : 'wheel';
  state.autoDrive = settings.auto === 'Автополоса';
  setEngineSoundEnabled(settings.sound !== 'Выкл');
  applySteerMode();
  applyEnvironmentSettings();
  syncEngineAndBrakeButtons();
  // Подписи в экране настроек
  const map = { 'set-sound': settings.sound, 'set-units': settings.units, 'set-steer': settings.steer,
    'set-auto': settings.auto, 'set-quality': settings.quality, 'set-trees': settings.trees };
  Object.entries(map).forEach(([id, v]) => {
    const b = $(id); if (!b) return;
    b.textContent = v;
    b.classList.toggle('on', v !== Object.values(DEFAULT_SETTINGS).find((d) => d === v) || false);
  });
}

// Переключатели в настройках: меняем значение, сохраняем, применяем
const settingKeys = {
  'set-sound': { key: 'sound', list: ['Вкл', 'Выкл'] },
  'set-units': { key: 'units', list: ['км/ч', 'mph'] },
  'set-steer': { key: 'steer', list: ['РУЛЬ', 'КНОПКИ'] },
  'set-auto': { key: 'auto', list: ['Ручное', 'Автополоса'] },
  'set-quality': { key: 'quality', list: ['Низкое', 'Среднее', 'Высокое'] },
  'set-trees': { key: 'trees', list: ['Вкл', 'Выкл'] }
};
Object.entries(settingKeys).forEach(([id, { key, list }]) => {
  on($(id), 'click', () => {
    const i = (list.indexOf(settings[key]) + 1) % list.length;
    settings[key] = list[i];
    saveSettings();
    applySettings();
  });
});

on($('btn-launch-game'), 'click', async () => {
  Object.assign(state, { weather: homeDraft.weather, track: homeDraft.track, autoDrive: settings.auto === 'Автополоса', unit: settings.units === 'mph' ? 'mph' : 'kmh' });
  applyEnvironmentSettings();
  if (homeScreenEl) homeScreenEl.classList.add('hidden');
  await safeAudioInit();
  syncEngineAndBrakeButtons();
});
on($('btn-home'), 'pointerdown', (e) => { e.preventDefault(); if (homeScreenEl) homeScreenEl.classList.remove('hidden'); });
on(btnMoreEl, 'pointerdown', (e) => { e.preventDefault(); if (menuExtraEl) menuExtraEl.classList.toggle('open'); });

function showSoon() { showTempHint('Скоро'); }
on($('btn-camera'), 'pointerdown', (e) => { e.preventDefault(); showSoon(); });
on($('btn-pause'), 'pointerdown', (e) => { e.preventDefault(); showSoon(); });

async function safeAudioInit() {
  try { await initEngineAudio(); } catch (e) { console.warn('Звук не инициализирован', e); }
}

const pedalUI = {
  clutch: { track: document.querySelector('#pedal-clutch .pedal-track'), fill: $('fill-clutch'), cap: $('cap-clutch') },
  brake: { track: document.querySelector('#pedal-brake .pedal-track'), fill: $('fill-brake'), cap: $('cap-brake') },
  gas: { track: document.querySelector('#pedal-gas .pedal-track'), fill: $('fill-gas'), cap: $('cap-gas') }
};
function renderPedalVisual(k) {
  const v = THREE.MathUtils.clamp(pedals[k], 0, 1), ui = pedalUI[k];
  if (!ui || !ui.fill || !ui.cap || !ui.track) return;
  ui.fill.style.height = `${Math.round(v * 100)}%`;
  const travel = Math.max(0, (ui.track.clientHeight || 132) - (ui.cap.offsetHeight || 24) - 4);
  ui.cap.style.bottom = `${Math.round(2 + v * travel)}px`;
}
function bindPedal(id, k) {
  const box = $(id);
  if (!box) return;
  const track = box.querySelector('.pedal-track');
  let ptr = null;
  const upd = (e) => { const r = track.getBoundingClientRect(); pedals[k] = THREE.MathUtils.clamp(1 - (e.clientY - r.top) / r.height, 0, 1); renderPedalVisual(k); };
  on(box, 'pointerdown', async (e) => { e.preventDefault(); await safeAudioInit(); ptr = e.pointerId; box.setPointerCapture(ptr); upd(e); });
  on(box, 'pointermove', (e) => { if (e.pointerId === ptr) upd(e); });
  const rel = (e) => { if (e.pointerId === ptr) { ptr = null; pedals[k] = 0; renderPedalVisual(k); } };
  on(box, 'pointerup', rel); on(box, 'pointercancel', rel);
}
bindPedal('pedal-clutch', 'clutch'); bindPedal('pedal-brake', 'brake'); bindPedal('pedal-gas', 'gas');
['clutch', 'brake', 'gas'].forEach(renderPedalVisual);

const gearNodes = Array.from(document.querySelectorAll('.gear-node'));
let tempHintTimer = 0, tempHintText = '', tempHintWarn = false;
function showTempHint(text, warn = false) { tempHintText = text; tempHintWarn = warn; tempHintTimer = 2.2; }

function setGear(g) {
  if (g === state.gear) return;
  if (state.shiftTimer > 0) return;
  if (pedals.clutch < CLUTCH_SHIFT_MIN) {
    showTempHint('Выжми сцепление, чтобы переключить передачу!', true);
    return;
  }
  state.gear = g;
  state.shiftTimer = SHIFT_PAUSE;
  setText(topGearEl, g);
  gearNodes.forEach((n) => n.classList.toggle('active', n.dataset.gear === g));
}

let shifterPtr = null;
const SHIFTER_HIT_R = 22;

function nodeCenterInShifter(node) {
  const box = hShifter.getBoundingClientRect();
  const r = node.getBoundingClientRect();
  return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
}
function moveKnob(x, y) {
  if (shifterKnob) shifterKnob.style.transform = `translate(${x - 12}px, ${y - 12}px)`;
}
function gearAtPoint(x, y) {
  let best = null, bd = SHIFTER_HIT_R;
  for (const n of gearNodes) {
    const c = nodeCenterInShifter(n);
    const d = Math.hypot(x - c.x, y - c.y);
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}
function snapKnobToGear(g) {
  const n = gearNodes.find((x) => x.dataset.gear === g);
  if (n) { const c = nodeCenterInShifter(n); moveKnob(c.x, c.y); }
}
function localPoint(e) {
  const box = hShifter.getBoundingClientRect();
  return { x: e.clientX - box.left, y: e.clientY - box.top };
}

on(hShifter, 'pointerdown', (e) => {
  e.preventDefault();
  shifterPtr = e.pointerId;
  hShifter.setPointerCapture(shifterPtr);
  const p = localPoint(e);
  moveKnob(p.x, p.y);
});
on(hShifter, 'pointermove', (e) => {
  if (e.pointerId !== shifterPtr) return;
  const p = localPoint(e);
  moveKnob(p.x, p.y);
});
on(hShifter, 'pointerup', (e) => {
  if (e.pointerId !== shifterPtr) return;
  shifterPtr = null;
  const p = localPoint(e);
  const node = gearAtPoint(p.x, p.y);
  const before = state.gear;
  if (node) {
    const target = node.dataset.gear;
    setGear(target);
    snapKnobToGear(state.gear === target ? target : before);
  } else {
    snapKnobToGear(before);
  }
});
on(hShifter, 'pointercancel', () => { shifterPtr = null; snapKnobToGear(state.gear); });

function syncEngineAndBrakeButtons() {
  const audioOn = getEngineAudio().enabled;
  setClass(btnStartEl, 'active-green', state.engineRunning);
  setClass(btnStartEl, 'active-orange', !state.engineRunning);
  setClass(btnHandbrakeEl, 'active-orange', state.handbrake);
  setClass(badgeHandbrakeEl, 'hidden', !state.handbrake);
  setClass(btnAutoDriveEl, 'active-blue', state.autoDrive);
  setText(btnAutoDriveEl, state.autoDrive ? 'АВТО: ВКЛ' : 'АВТО: ВЫКЛ');
  setClass(btnSoundEl, 'active-green', audioOn);
  setClass(btnSoundEl, 'active-orange', !audioOn);
  setText(btnSoundEl, audioOn ? 'ЗВУК' : 'ТИХО');
}
requestAnimationFrame(() => snapKnobToGear(state.gear));

on(btnStartEl, 'pointerdown', async (e) => {
  e.preventDefault(); await safeAudioInit();
  const spec = CAR_SPECS.vaz2107;
  if (state.engineRunning) { state.engineRunning = false; state.rpm = 0; }
  else if (state.gear === 'N' || pedals.clutch > CLUTCH_SHIFT_MIN) { state.engineRunning = true; state.stalled = false; state.rpm = spec.idleRpm + 80; }
  else showTempHint('Для запуска выжми сцепление или поставь N', true);
  syncEngineAndBrakeButtons();
});
on(btnHandbrakeEl, 'pointerdown', (e) => { e.preventDefault(); state.handbrake = !state.handbrake; syncEngineAndBrakeButtons(); });
on(btnAutoDriveEl, 'pointerdown', (e) => {
  e.preventDefault();
  state.autoDrive = !state.autoDrive;
  settings.auto = state.autoDrive ? 'Автополоса' : 'Ручное';
  saveSettings();
  applySettings();
});
on(btnSoundEl, 'pointerdown', async (e) => {
  e.preventDefault(); await safeAudioInit();
  const on2 = !getEngineAudio().enabled;
  setEngineSoundEnabled(on2);
  settings.sound = on2 ? 'Вкл' : 'Выкл';
  saveSettings();
  applySettings();
});
on(btnResetEl, 'pointerdown', (e) => {
  e.preventDefault();
  const spec = CAR_SPECS.vaz2107;
  Object.assign(state, { x: -2.1, z: 55, yaw: 0, vx: 0, vz: 0, steerAngle: 0, engineRunning: true, stalled: false, rpm: spec.idleRpm, handbrake: true, gear: 'N', shiftTimer: 0 });
  setText(topGearEl, 'N');
  gearNodes.forEach((n) => n.classList.toggle('active', n.dataset.gear === 'N'));
  snapKnobToGear('N');
  syncEngineAndBrakeButtons();
});

function applySteerMode() {
  const isWheel = state.steerMode === 'wheel';
  if (steerButtonsWrap) steerButtonsWrap.style.display = isWheel ? 'none' : 'flex';
  if (wheelOverlay) wheelOverlay.classList.toggle('visible', isWheel);
  setText(btnSteerModeEl, isWheel ? 'РУЛЬ' : 'КНОПКИ');
}
state.steerMode = settings.steer === 'КНОПКИ' ? 'buttons' : 'wheel';
applySteerMode();

on(btnSteerModeEl, 'pointerdown', (e) => {
  e.preventDefault();
  state.steerMode = state.steerMode === 'buttons' ? 'wheel' : 'buttons';
  settings.steer = state.steerMode === 'buttons' ? 'КНОПКИ' : 'РУЛЬ';
  saveSettings();
  applySteerMode();
});

function bindHold(id, k) {
  const el = $(id);
  if (!el) return;
  on(el, 'pointerdown', async (e) => { e.preventDefault(); await safeAudioInit(); keyInput[k] = true; el.classList.add('pressed'); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => on(el, ev, (e) => { e.preventDefault(); keyInput[k] = false; el.classList.remove('pressed'); }));
}
bindHold('btn-left', 'left'); bindHold('btn-right', 'right');

let wheelPtr = null, lastWheelAngle = 0;
on(wheelOverlay, 'pointerdown', async (e) => {
  e.preventDefault(); await safeAudioInit(); wheelPtr = e.pointerId; wheelOverlay.setPointerCapture(wheelPtr);
  const r = wheelOverlay.getBoundingClientRect();
  lastWheelAngle = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
});
on(wheelOverlay, 'pointermove', (e) => {
  if (e.pointerId !== wheelPtr) return;
  const r = wheelOverlay.getBoundingClientRect();
  const a = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  let d = a - lastWheelAngle;
  if (d > Math.PI) d -= TWO_PI;
  if (d < -Math.PI) d += TWO_PI;
  lastWheelAngle = a;
  state.steerAngle = THREE.MathUtils.clamp(state.steerAngle - d * 0.24, -maxSteerRad, maxSteerRad);
});
on(wheelOverlay, 'pointerup', (e) => { if (e.pointerId === wheelPtr) wheelPtr = null; });

function stepPhysics(dt) {
  const spec = CAR_SPECS.vaz2107;
  state.hitCooldown = Math.max(0, state.hitCooldown - dt);
  state.shiftTimer = Math.max(0, state.shiftTimer - dt);
  tempHintTimer = Math.max(0, tempHintTimer - dt);

  if (state.autoDrive) {
    const laneX = state.x > 0.2 ? 2.1 : -2.1;
    const offset = laneX - state.x;
    const headingErr = -state.yaw;
    const targetSteer = THREE.MathUtils.clamp(offset * 0.12 + headingErr * 0.9, -maxSteerRad * 0.35, maxSteerRad * 0.35);
    state.steerAngle += (targetSteer - state.steerAngle) * Math.min(1, 2.5 * dt);
  } else {
    const sp = THREE.MathUtils.degToRad(58);
    if (keyInput.left && !keyInput.right) state.steerAngle = Math.min(maxSteerRad, state.steerAngle + sp * dt);
    else if (keyInput.right && !keyInput.left) state.steerAngle = Math.max(-maxSteerRad, state.steerAngle - sp * dt);
  }

  const wheelVisualRot = (state.steerAngle / maxSteerRad) * THREE.MathUtils.degToRad(380);
  cabinWheelPivot.rotation.z = wheelVisualRot;
  if (wheelOverlay) wheelOverlay.style.transform = `rotate(${-THREE.MathUtils.radToDeg(wheelVisualRot)}deg)`;

  const clutchPos = pedals.clutch;
  let engagement = 0;
  if (clutchPos <= CLUTCH_BITE_START) engagement = 1;
  else if (clutchPos < CLUTCH_BITE_END) {
    const t = (CLUTCH_BITE_END - clutchPos) / (CLUTCH_BITE_END - CLUTCH_BITE_START);
    engagement = t * t * (3 - 2 * t);
  }
  const shifting = state.shiftTimer > 0;
  const effEngagement = shifting ? 0 : engagement;

  const totalRatio = (spec.gears[state.gear] || 0) * spec.finalDrive;
  const fwdX = -Math.sin(state.yaw), fwdZ = -Math.cos(state.yaw);
  const rightX = Math.cos(state.yaw), rightZ = -Math.sin(state.yaw);
  let vForward = state.vx * fwdX + state.vz * fwdZ;
  let vLateral = state.vx * rightX + state.vz * rightZ;

  const throttle = pedals.gas;
  const totalBrake = Math.max(pedals.brake, state.handbrake ? 0.92 : 0);

  let wheelDriveTorque = 0;
  if (!state.engineRunning) {
    state.rpm = Math.max(0, state.rpm - 2400 * dt);
  } else if (totalRatio === 0 || effEngagement < 0.02) {
    const targetFreeRpm = spec.idleRpm + throttle * (spec.redlineRpm - spec.idleRpm);
    state.rpm += (targetFreeRpm - state.rpm) * Math.min(1, 9.5 * dt);
  } else {
    const subSteps = 4, subDt = dt / subSteps;
    let engineOmega = (state.rpm * TWO_PI) / 60;
    const transOmega = (vForward / spec.wheelRadius) * totalRatio;
    for (let s = 0; s < subSteps; s++) {
      const curRpm = (engineOmega * 60) / TWO_PI;
      const maxTorque = sampleTorqueCurve(spec.torqueCurve, curRpm);
      const idleDeficit = THREE.MathUtils.clamp((spec.idleRpm - curRpm) / 220, 0, 1.4);
      const effGas = Math.min(1, Math.max(throttle, idleDeficit * 0.48));
      let engineTorque = maxTorque * effGas * (curRpm > spec.redlineRpm ? 0 : 1);
      engineTorque -= (curRpm / spec.redlineRpm) * 28 * (1 - effGas * 0.7);
      const cap = spec.maxClutchTorque * effEngagement;
      const clutchTorque = THREE.MathUtils.clamp((engineOmega - transOmega) * 16.0 * effEngagement, -cap, cap);
      engineOmega = Math.max(0, engineOmega + ((engineTorque - clutchTorque) / spec.flywheelInertia) * subDt);
      wheelDriveTorque += (clutchTorque * totalRatio * 0.91) / subSteps;
    }
    state.rpm = (engineOmega * 60) / TWO_PI;
    if (state.rpm < spec.stallRpm) {
      state.engineRunning = false; state.stalled = true; state.rpm = 0; state.noStallMeters = 0;
      syncEngineAndBrakeButtons();
      showTempHint('Двигатель заглох под нагрузкой сцепления!', true);
    }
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

  const nFwdX = -Math.sin(state.yaw), nFwdZ = -Math.cos(state.yaw);
  const nRightX = Math.cos(state.yaw), nRightZ = -Math.sin(state.yaw);
  const prevX = state.x, prevZ = state.z;
  state.vx = nFwdX * vForward + nRightX * vLateral;
  state.vz = nFwdZ * vForward + nRightZ * vLateral;
  state.x += state.vx * dt; state.z += state.vz * dt;

  const limit = roadWidth / 2 - spec.width * 0.45 + 2.4;
  if (Math.abs(state.x) > limit) {
    state.x = Math.sign(state.x) * limit; state.vx *= -0.15;
    if (state.hitCooldown <= 0 && hitBorderEl) {
      state.hitCooldown = 0.25;
      hitBorderEl.classList.add('active');
      setTimeout(() => hitBorderEl.classList.remove('active'), 150);
    }
  }

  const dDist = Math.hypot(state.x - prevX, state.z - prevZ);
  state.totalMeters += dDist;
  if (state.engineRunning) state.noStallMeters += dDist;
  if (state.z < -175) state.z += 340;
  if (state.z > 175) state.z -= 340;

  car.position.set(state.x, 0, state.z);
  car.rotation.y = state.yaw;
  cabinCam.position.set(state.x - 0.30 * nRightX + 0.10 * nFwdX, 1.12, state.z - 0.30 * nRightZ + 0.10 * nFwdZ);
  cabinCam.lookAt(state.x - 0.30 * nRightX + nFwdX * 24, 1.02, state.z - 0.30 * nRightZ + nFwdZ * 24);

  rearCam.position.set(state.x, 1.32, state.z);
  rearCam.lookAt(state.x - nFwdX * 30, 1.05, state.z - nFwdZ * 30);
  const lm = new THREE.Vector3(state.x - 0.96 * nRightX + 0.45 * nFwdX, 1.02, state.z - 0.96 * nRightZ + 0.45 * nFwdZ);
  leftCam.position.copy(lm);
  leftCam.lookAt(lm.x - nFwdX * 28 - nRightX * 3, 0.88, lm.z - nFwdZ * 28 - nRightZ * 3);

  const speedMs = Math.hypot(state.vx, state.vz);
  const speedDisp = Math.round(state.unit === 'mph' ? speedMs * 2.23694 : speedMs * 3.6);
  setText(topSpeedEl, speedDisp);
  const rpmInt = Math.round(state.rpm);
  if (rpmFillEl) rpmFillEl.style.width = `${Math.min(100, (rpmInt / spec.redlineRpm) * 100)}%`;
  setText(statDistEl, `${(state.totalMeters / 1000).toFixed(1)} км`);
  setText(statNoStallEl, `Без заглохания ${(state.noStallMeters / 1000).toFixed(1)} / 10.0 км`);

  updateEngineAudio(state.rpm, throttle, state.engineRunning, spec.redlineRpm);

  if (tempHintTimer > 0) {
    setText(hintTextEl, tempHintText);
    setClass(hintTextEl, 'warn', tempHintWarn);
  } else {
    setClass(hintTextEl, 'warn', false);
    if (!state.engineRunning) {
      setText(hintTextEl, 'Мотор заглушен — выжми сцепление (или N) и нажми START');
      setClass(hintTextEl, 'warn', true);
    } else if (state.handbrake) setText(hintTextEl, 'Сними ручник (P), выжми сцепление и включи 1-ю передачу');
    else if (state.gear === 'N') setText(hintTextEl, 'Выжми сцепление и включи 1-ю передачу');
    else setText(hintTextEl, `${spec.name} · Передача ${state.gear}${state.autoDrive ? ' · АВТО' : ''}`);
  }
}

let lastTime = performance.now();
function animate(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  stepPhysics(dt);
  renderer.render(scene, cabinCam);
  if (currentQuality().mirrors) {
    rearRenderer.render(scene, rearCam);
    leftRenderer.render(scene, leftCam);
  }
  requestAnimationFrame(animate);
}

// Старт: применяем сохранённые настройки
applySettings();
requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  cabinCam.aspect = window.innerWidth / window.innerHeight;
  cabinCam.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  syncMirrorSizes();
  ['clutch', 'brake', 'gas'].forEach(renderPedalVisual);
  snapKnobToGear(state.gear);
});