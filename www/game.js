import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { initEngineAudio, updateEngineAudio, setEngineSoundEnabled, getEngineAudio } from './engine-audio.js';

// ---------- КОНСТАНТЫ МАШИНЫ И КАБИНЫ ----------
const TWO_PI = Math.PI * 2;
const CAR_LENGTH = 4.1;
const STEER_AXIS = 'z';
const STEER_SIGN = 1;
const MODEL_FLIP = true;
// Позиция водителя в локальных координатах машины (метры). X влево, Y высота глаз, Z назад/вперёд.
const DRIVER_EYE = { x: 0.55, y: 2.05, z: 0.55 };
// Точка взгляда вперёд через лобовое стекло
const DRIVER_LOOK = { x: 0.55, y: 1.9, z: 5.0 };
const DRIVER_NEAR = 0.08;
const DRIVER_FOV = 70;
const DEV_STEP_POS = 0.1;
const DEV_STEP_ROT = THREE.MathUtils.degToRad(5);
const HUD_SCALE_W = 'min(286px,30vw)';

const $ = (id) => document.getElementById(id);
const on = (el, ev, fn) => { if (el) el.addEventListener(ev, fn); };
const setText = (el, t) => { if (el) el.textContent = t; };
const setClass = (el, cls, v) => { if (el) el.classList.toggle(cls, v); };

// ---------- НАСТРОЙКИ ----------
const SETTINGS_KEY = 'vaz2107_settings_v1';
const DEFAULT_SETTINGS = { sound: 'Вкл', units: 'км/ч', steer: 'РУЛЬ', auto: 'Ручное', quality: 'Среднее', trees: 'Вкл' };
const settings = loadSettings();
function loadSettings() {
  try { return { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}) }; }
  catch (e) { return { ...DEFAULT_SETTINGS }; }
}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {} }

const QUALITY = {
  'Низкое':  { pixelRatio: 1,   fogNear: 60,  fogFar: 220, mirrors: false },
  'Среднее': { pixelRatio: 1.5, fogNear: 85,  fogFar: 290, mirrors: true  },
  'Высокое': { pixelRatio: 2,   fogNear: 110, fogFar: 340, mirrors: true  }
};
function currentQuality() { return QUALITY[settings.quality] || QUALITY['Среднее']; }

// ---------- РЕНДЕР ----------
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

// ---------- СЦЕНА ----------
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x7dd3fc);
scene.fog = new THREE.Fog(0xbae6fd, 85, 290);
const hemiLight = new THREE.HemisphereLight(0xf0f9ff, 0x3f6212, 1.2);
scene.add(hemiLight);
const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.5);
sunLight.position.set(45, 70, 35);
scene.add(sunLight);

const cabinCam = new THREE.PerspectiveCamera(DRIVER_FOV, window.innerWidth / window.innerHeight, DRIVER_NEAR, 340);
const rearCam = new THREE.PerspectiveCamera(52, 152 / 44, 0.2, 190);
const leftCam = new THREE.PerspectiveCamera(54, 108 / 56, 0.2, 190);
const worldGroup = new THREE.Group();
scene.add(worldGroup);

// ---------- ТЕКСТУРЫ ----------
function makeCanvasTex(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const texLoader = new THREE.TextureLoader();
function applyFileTex(mat, file) {
  texLoader.load(
    `./assets/${file}`,
    (tx) => {
      tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
      tx.colorSpace = THREE.SRGBColorSpace;
      mat.map = tx;
      mat.needsUpdate = true;
    },
    undefined,
    () => { console.warn('Не загрузилась текстура', file); }
  );
}

const asphaltTex = makeCanvasTex(256, (g, s) => {
  g.fillStyle = '#3a3f47'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 1400; i++) {
    const v = 40 + Math.random() * 40;
    g.fillStyle = `rgba(${v},${v},${v + 4},${0.15 + Math.random() * 0.25})`;
    g.fillRect(Math.random() * s, Math.random() * s, 1 + Math.random() * 2, 1 + Math.random() * 2);
  }
});
const grassTex = makeCanvasTex(256, (g, s) => {
  g.fillStyle = '#4d7c2b'; g.fillRect(0, 0, s, s);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = Math.random() < 0.5 ? '#3f6b22' : '#5b8e34';
    g.globalAlpha = 0.35;
    g.beginPath(); g.arc(Math.random() * s, Math.random() * s, 2 + Math.random() * 6, 0, TWO_PI); g.fill();
  }
  g.globalAlpha = 1;
});
const kerbTex = makeCanvasTex(64, (g, s) => {
  g.fillStyle = '#d6d3cc'; g.fillRect(0, 0, s, s);
  g.fillStyle = '#b8443a'; g.fillRect(0, 0, s, s / 2);
});
const canopyFallbackTex = makeCanvasTex(128, (g, s) => {
  g.fillStyle = '#2f6b24';
  g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 2, 0, TWO_PI); g.fill();
});

const roadMat = new THREE.MeshStandardMaterial({ map: asphaltTex, roughness: 0.9, side: THREE.DoubleSide });
const grassMat = new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.95, side: THREE.DoubleSide });
const kerbMat = new THREE.MeshStandardMaterial({ map: kerbTex, roughness: 0.8, side: THREE.DoubleSide });
const lineMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, side: THREE.DoubleSide });
const finishMat = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.55, side: THREE.DoubleSide });
const barMat = new THREE.MeshStandardMaterial({ color: 0xdc2626 });
const hillMat = new THREE.MeshStandardMaterial({ color: 0x3f6b2a, roughness: 0.95 });

applyFileTex(roadMat, 'asphalt.jpg');
applyFileTex(grassMat, 'grass.jpg');

const treeMats = [
  new THREE.MeshStandardMaterial({ map: canopyFallbackTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 }),
  new THREE.MeshStandardMaterial({ map: canopyFallbackTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.85 })
];
applyFileTex(treeMats[0], 'tree1.png');
applyFileTex(treeMats[1], 'tree2.png');

// ---------- ДОРОГА 10 КМ С ПОВОРОТАМИ И УКЛОНАМИ ----------
const ROAD_W = 9.6;
const ROAD_LEN = 10000;
const STEP = 5;
const FINISH_DIST = ROAD_LEN;
const GRASS_HALF = 600;
const HW = ROAD_W / 2;

const TURNS = [
  [400, 0], [300, 15], [250, 0], [350, -35], [300, 0], [200, 80], [400, 0],
  [300, -20], [250, 40], [400, 0], [300, 12], [350, -90], [300, 0], [250, 30],
  [400, -15], [300, 0], [350, 45], [200, 0], [300, -10], [400, 60], [300, 0],
  [250, 20], [350, -40], [300, 0], [400, 85], [300, -15], [250, 0], [350, 35],
  [300, 0], [400, -25], [250, 10], [350, 0], [300, -70], [250, 0], [400, 20], [300, 0]
];

const GRADE_PATTERN = [
  [300, 0.06], [250, 0], [300, -0.06], [200, 0],
  [300, 0.08], [250, 0], [300, -0.08], [200, 0]
];
const GRADE_PERIOD = GRADE_PATTERN.reduce((s, [len]) => s + len, 0);
function rawGradeAt(d) {
  let m = d % GRADE_PERIOD;
  for (const [len, g] of GRADE_PATTERN) {
    if (m < len) return g;
    m -= len;
  }
  return 0;
}

const centerline = [];
{
  let x = 0, z = 0, heading = 0, dist = 0, segIndex = 0, segProgress = 0;
  while (dist < ROAD_LEN + 200) {
    centerline.push({ x, z, heading, dist, y: 0, grade: 0 });
    const [len, angDeg] = TURNS[segIndex % TURNS.length];
    heading += (angDeg * Math.PI / 180) / (len / STEP);
    x += Math.sin(heading) * STEP;
    z -= Math.cos(heading) * STEP;
    dist += STEP;
    segProgress += STEP;
    if (segProgress >= len) { segProgress = 0; segIndex++; }
  }
}
{
  const n = centerline.length;
  const raw = centerline.map((p) => rawGradeAt(p.dist));
  const W = 20;
  let y = 0;
  for (let i = 0; i < n; i++) {
    let sum = 0, cnt = 0;
    for (let k = Math.max(0, i - W); k <= Math.min(n - 1, i + W); k++) { sum += raw[k]; cnt++; }
    const g = sum / cnt;
    centerline[i].grade = g;
    centerline[i].y = y;
    y += g * STEP;
  }
}

function centerAt(d) {
  const i = Math.min(centerline.length - 2, Math.max(0, Math.floor(d / STEP)));
  const a = centerline[i], b = centerline[i + 1];
  const t = (d - a.dist) / STEP;
  return {
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    heading: a.heading + (b.heading - a.heading) * t,
    y: a.y + (b.y - a.y) * t,
    grade: a.grade + (b.grade - a.grade) * t
  };
}

function strip(i0, i1, oA, oB, yAdd, mat, vScale = 12) {
  const pos = [], uv = [], idx = [];
  for (let i = i0; i <= i1; i++) {
    const p = centerline[i];
    const nx = Math.cos(p.heading), nz = Math.sin(p.heading);
    pos.push(p.x + nx * oA, p.y + yAdd, p.z + nz * oA, p.x + nx * oB, p.y + yAdd, p.z + nz * oB);
    uv.push(oA / 12, p.dist / vScale, oB / 12, p.dist / vScale);
    if (i < i1) { const k = (i - i0) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat);
  worldGroup.add(m);
  return m;
}

const LAST = centerline.length - 1;
strip(0, LAST, -HW, HW, 0.01, roadMat);
strip(0, LAST, -GRASS_HALF, GRASS_HALF, -0.03, grassMat);
strip(0, LAST, HW, HW + 0.3, 0.14, kerbMat);
strip(0, LAST, -HW - 0.3, -HW, 0.14, kerbMat);
strip(0, LAST, HW - 0.44, HW - 0.26, 0.02, lineMat);
strip(0, LAST, -HW + 0.26, -HW + 0.44, 0.02, lineMat);
for (let i = 0; i < LAST - 4; i += 8) {
  if ((i / 8) % 2 === 0) strip(i, i + 4, -0.08, 0.08, 0.02, lineMat);
}

// Холмы по краю карты: декорация за туманом, без физики
for (let i = 0; i < centerline.length; i += 150) {
  const p = centerline[i];
  const nx = Math.cos(p.heading), nz = Math.sin(p.heading);
  const side = (i / 150) % 2 === 0 ? 1 : -1;
  const off = HW + 70 + Math.random() * 60;
  const r = 45 + Math.random() * 35;
  const hill = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 8, 0, TWO_PI, 0, Math.PI / 2), hillMat);
  hill.scale.y = 0.45;
  hill.position.set(p.x + side * nx * off, p.y - 1, p.z + side * nz * off);
  worldGroup.add(hill);
}

// Деревья-billboard у обочины
const billboards = [];
const treeKinds = [
  { mat: treeMats[0], h: 8 },
  { mat: treeMats[1], h: 6 }
];
for (let i = 0; i < centerline.length; i += 9) {
  const p = centerline[i];
  const nx = Math.cos(p.heading), nz = Math.sin(p.heading);
  const idx = Math.floor(i / 9);
  const side = idx % 2 === 0 ? 1 : -1;
  const kind = treeKinds[idx % 2];
  const h = kind.h * (0.92 + Math.random() * 0.16);
  const off = HW + 4 + Math.random() * 2;
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5 * h, h), kind.mat);
  mesh.position.set(p.x + side * nx * off, p.y + h / 2, p.z + side * nz * off);
  worldGroup.add(mesh);
  billboards.push(mesh);
}

// Финиш
const finishPt = centerAt(FINISH_DIST);
{
  const bar = new THREE.Mesh(new THREE.BoxGeometry(ROAD_W, 0.8, 0.2), barMat);
  bar.position.set(finishPt.x, finishPt.y + 0.4, finishPt.z);
  bar.rotation.y = -finishPt.heading;
  worldGroup.add(bar);
  const fi = Math.floor(FINISH_DIST / STEP);
  strip(fi - 1, fi + 1, -(HW - 0.5), HW - 0.5, 0.03, finishMat);
}
const FINISH_ZONE_HALF = 6;

// ---------- МАШИНА (car.glb) ----------
const car = new THREE.Group();
car.rotation.order = 'YXZ';
scene.add(car);
const carRoot = new THREE.Group();
car.add(carRoot);

// Камера кабины — дочерний объект машины (едет вместе с кузовом)
cabinCam.near = DRIVER_NEAR;
cabinCam.updateProjectionMatrix();
car.add(cabinCam);

let steerPivot = null;
let carReady = false;

function findNodeByName(node, name) {
  if (node.name === name) return node;
  for (const ch of node.children) {
    const r = findNodeByName(ch, name);
    if (r) return r;
  }
  return null;
}

function setupSteerWheel(root) {
  const sw = findNodeByName(root, 'Steerwheel');
  if (!sw || !sw.parent) { console.warn('Не найдена группа Steerwheel'); return null; }
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(sw);
  const centerW = box.getCenter(new THREE.Vector3());
  const localC = sw.parent.worldToLocal(centerW.clone());
  const pivot = new THREE.Group();
  pivot.position.copy(localC);
  sw.parent.add(pivot);
  pivot.attach(sw);
  return pivot;
}

// Базовая позиция водителя и взгляд вперёд (локальные координаты машины)
function placeDriverCamera() {
  cabinCam.position.set(DRIVER_EYE.x, DRIVER_EYE.y, DRIVER_EYE.z);
  cabinCam.lookAt(DRIVER_LOOK.x, DRIVER_LOOK.y, DRIVER_LOOK.z);
}

// Прозрачные стёкла
function makeGlassTransparent(root) {
  const re = /glass|window|stekl|стекл/i;
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const isGlass = re.test(o.name) || mats.some((m) => re.test(m.name || ''));
    if (!isGlass) return;
    const cloned = mats.map((m) => {
      const c = m.clone();
      c.transparent = true;
      c.opacity = 0.25;
      c.depthWrite = false;
      c.side = THREE.DoubleSide;
      c.needsUpdate = true;
      return c;
    });
    o.material = Array.isArray(o.material) ? cloned : cloned[0];
    o.renderOrder = 2;
  });
}

new GLTFLoader().load(
  './assets/car.glb',
  (gltf) => {
    const model = gltf.scene;
    model.updateMatrixWorld(true);
    let box = new THREE.Box3().setFromObject(model);
    let size = box.getSize(new THREE.Vector3());
    if (size.x > size.z) model.rotation.y = Math.PI / 2;
    model.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(model);
    size = box.getSize(new THREE.Vector3());
    const k = CAR_LENGTH / (Math.max(size.x, size.z) || 1);
    model.scale.multiplyScalar(k);
    model.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(model);
    const c = box.getCenter(new THREE.Vector3());
    model.position.x -= c.x;
    model.position.z -= c.z;
    model.position.y -= box.min.y;
    if (MODEL_FLIP) model.rotation.y += Math.PI;
    model.updateMatrixWorld(true);
    carRoot.add(model);
    makeGlassTransparent(model);
    steerPivot = setupSteerWheel(model);
    placeDriverCamera();
    carReady = true;
  },
  undefined,
  (e) => { console.warn('car.glb не загрузился', e); }
);

const maxSteerRad = THREE.MathUtils.degToRad(34);
const state = {
  x: 0, y: 0, z: 0, yaw: 0, pitch: 0, vx: 0, vz: 0, steerAngle: 0,
  dist: 0, lateral: 0,
  gear: 'N', engineRunning: true, stalled: false, rpm: 900, handbrake: true,
  totalMeters: 0, noStallMeters: 0, hitCooldown: 0,
  autoDrive: false, weather: 'clear-day', unit: 'kmh',
  shiftTimer: 0, finished: false, stallPoint: 0, steerMode: 'wheel',
  signal: 'off', speedMs: 0
};
{ const s = centerAt(0); state.x = s.x; state.z = s.z; state.y = s.y; state.yaw = s.heading; }
const pedals = { clutch: 0, brake: 0, gas: 0 };
const keyInput = { left: false, right: false };
const CLUTCH_BITE_START = 0.30, CLUTCH_BITE_END = 0.50, CLUTCH_SHIFT_MIN = 0.70, SHIFT_PAUSE = 0.4;

// ---------- DEV-РЕЖИМ: УПРАВЛЕНИЕ КАМЕРОЙ ----------
// Меняет только локальную позицию/поворот cabinCam относительно car
const devCam = { fov: DRIVER_FOV };
const devRot = { x: 0, y: 0, z: 0 }; // локальный поворот камеры (углы в радианах)

function applyDevCam() {
  cabinCam.rotation.set(devRot.x, devRot.y, devRot.z, 'YXZ');
  cabinCam.fov = devCam.fov;
  cabinCam.updateProjectionMatrix();
  updateDevReadout();
}

function resetDevCam() {
  devRot.x = 0; devRot.y = 0; devRot.z = 0;
  devCam.fov = DRIVER_FOV;
  cabinCam.position.set(DRIVER_EYE.x, DRIVER_EYE.y, DRIVER_EYE.z);
  cabinCam.lookAt(DRIVER_LOOK.x, DRIVER_LOOK.y, DRIVER_LOOK.z);
  // lookAt задаёт rotation, поэтому синхронизируем devRot с результатом
  devRot.x = cabinCam.rotation.x; devRot.y = cabinCam.rotation.y; devRot.z = cabinCam.rotation.z;
  applyDevCam();
}

const devPanel = document.createElement('div');
devPanel.id = 'dev-panel';
devPanel.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:500;background:rgba(0,0,0,.88);border:1px solid #444;border-radius:12px;padding:8px;color:#e5e7eb;font:12px monospace;display:none;width:260px;max-height:80vh;overflow:auto;';
devPanel.innerHTML = `
  <div id="dev-readout" style="white-space:pre;margin-bottom:6px;color:#fde68a;"></div>
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-bottom:6px;">
    <span></span><button data-pos="z" data-d="1" class="dev-b">⬆ Вперёд</button><span></span>
    <button data-pos="x" data-d="1" class="dev-b">⬅ Влево</button><button data-pos="y" data-d="1" class="dev-b">🔼 Вверх</button><button data-pos="x" data-d="-1" class="dev-b">➡ Вправо</button>
    <span></span><button data-pos="z" data-d="-1" class="dev-b">⬇ Назад</button><span></span>
    <button data-pos="y" data-d="-1" class="dev-b">🔽 Вниз</button><span></span><span></span>
  </div>
  <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-bottom:6px;">
    <button data-rot="y" data-d="1" class="dev-b">↺ Влево (yaw−)</button>
    <button data-rot="y" data-d="-1" class="dev-b">↻ Вправо (yaw+)</button>
    <button data-rot="x" data-d="1" class="dev-b">📐 Вверх (pitch+)</button>
    <button data-rot="x" data-d="-1" class="dev-b">📐 Вниз (pitch−)</button>
  </div>
  <label style="display:block;margin-bottom:6px;">FOV: <span id="dev-fov-val"></span>
    <input id="dev-fov" type="range" min="40" max="110" step="1" value="${DRIVER_FOV}" style="width:100%;">
  </label>
  <button id="dev-reset" class="dev-b" style="width:100%;">Сброс (Reset)</button>
`;
const devStyle = document.createElement('style');
devStyle.textContent = '.dev-b{background:#1f1f1f;color:#f2f2f2;border:1px solid #3a3a3a;border-radius:6px;padding:6px 2px;font:12px monospace;cursor:pointer;}';
document.head.appendChild(devStyle);
document.body.appendChild(devPanel);

const devToggle = document.createElement('button');
devToggle.id = 'dev-toggle';
devToggle.textContent = 'DEV';
devToggle.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:501;padding:6px 10px;background:#000;color:#fde68a;border:1px solid #555;border-radius:8px;font:bold 12px monospace;';
document.body.appendChild(devToggle);

function updateDevReadout() {
  const p = cabinCam.position, r = cabinCam.rotation;
  const deg = (v) => (THREE.MathUtils.radToDeg(v)).toFixed(1);
  setText($('dev-readout'),
    `pos x ${p.x.toFixed(2)}  y ${p.y.toFixed(2)}  z ${p.z.toFixed(2)}\n` +
    `rot x ${deg(r.x)}°  y ${deg(r.y)}°  z ${deg(r.z)}°\n` +
    `fov ${devCam.fov}`);
  setText($('dev-fov-val'), String(devCam.fov));
}

on(devToggle, 'click', () => {
  const open = devPanel.style.display !== 'none';
  devPanel.style.display = open ? 'none' : 'block';
  devToggle.style.display = open ? 'block' : 'none';
  if (!open) updateDevReadout();
});

devPanel.querySelectorAll('[data-pos]').forEach((b) => on(b, 'click', () => {
  const axis = b.dataset.pos, d = Number(b.dataset.d) * DEV_STEP_POS;
  cabinCam.position[axis] += d;
  updateDevReadout();
}));
devPanel.querySelectorAll('[data-rot]').forEach((b) => on(b, 'click', () => {
  const axis = b.dataset.rot, d = Number(b.dataset.d) * DEV_STEP_ROT;
  devRot[axis] += d;
  applyDevCam();
}));
on($('dev-fov'), 'input', (e) => { devCam.fov = Number(e.target.value); applyDevCam(); });
on($('dev-reset'), 'click', resetDevCam);

// ---------- 2D-ПРИБОРКА (HUD, уменьшена по масштабу контейнера) ----------
const hudRoot = document.querySelector('#game-root .hud');
const dash = document.createElement('canvas');
dash.width = 560; dash.height = 190;
dash.style.cssText = `position:absolute;top:calc(10px + env(safe-area-inset-top));left:50%;transform:translateX(-50%);width:${HUD_SCALE_W};height:auto;border-radius:12px;pointer-events:auto;`;
if (hudRoot) hudRoot.appendChild(dash);
const dctx = dash.getContext('2d');
let blinkOn = true, blinkT = 0;
on(dash, 'pointerdown', (e) => {
  e.preventDefault();
  const r = dash.getBoundingClientRect();
  const x = (e.clientX - r.left) * (dash.width / r.width);
  if (x < 110) state.signal = state.signal === 'left' ? 'off' : 'left';
  else if (x > 450) state.signal = state.signal === 'right' ? 'off' : 'right';
});

function drawGauge(cx, cy, r, val, max, major, labelUnit, redFrom) {
  const A0 = 0.75 * Math.PI, SW = 1.5 * Math.PI;
  const ctx = dctx;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TWO_PI);
  ctx.fillStyle = '#0c0c0c'; ctx.fill();
  ctx.strokeStyle = '#3f3f46'; ctx.lineWidth = 2; ctx.stroke();
  if (redFrom != null) {
    ctx.beginPath(); ctx.arc(cx, cy, r - 6, A0 + SW * redFrom / max, A0 + SW);
    ctx.strokeStyle = '#b91c1c'; ctx.lineWidth = 4; ctx.stroke();
  }
  ctx.font = 'bold 12px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (let v = 0; v <= max + 0.001; v += major) {
    const a = A0 + SW * v / max;
    const ca = Math.cos(a), sa = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(cx + ca * (r - 6), cy + sa * (r - 6));
    ctx.lineTo(cx + ca * (r - 14), cy + sa * (r - 14));
    ctx.strokeStyle = '#e5e7eb'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#e5e7eb';
    ctx.fillText(String(Math.round(v)), cx + ca * (r - 26), cy + sa * (r - 26));
  }
  const v = THREE.MathUtils.clamp(val, 0, max);
  const na = A0 + SW * v / max;
  ctx.beginPath(); ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(na) * (r - 10), cy + Math.sin(na) * (r - 10));
  ctx.strokeStyle = '#fb923c'; ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, 5, 0, TWO_PI); ctx.fillStyle = '#fb923c'; ctx.fill();
  ctx.font = 'bold 11px monospace'; ctx.fillStyle = '#9ca3af';
  ctx.fillText(labelUnit, cx, cy + r * 0.5);
}

function drawDash(speedKmh, rpm, gear, handbrake, signal) {
  const ctx = dctx, W = dash.width, H = dash.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#2a2a2a'; ctx.lineWidth = 2; ctx.strokeRect(1, 1, W - 2, H - 2);

  const mph = state.unit === 'mph';
  const shownSpeed = mph ? speedKmh / 1.60934 : speedKmh;
  drawGauge(150, 100, 78, shownSpeed, mph ? 100 : 160, mph ? 10 : 20, mph ? 'mph' : 'км/ч', null);
  drawGauge(410, 100, 78, rpm / 1000, 7, 1, 'x1000', 6);

  const gearColor = gear === 'N' ? '#22c55e' : gear === 'R' ? '#ef4444' : '#38bdf8';
  ctx.font = 'bold 64px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = gearColor; ctx.fillText(gear, 280, 80);

  ctx.beginPath(); ctx.arc(280, 158, 14, 0, TWO_PI);
  ctx.fillStyle = handbrake ? '#7f1d1d' : '#1a1a1a'; ctx.fill();
  ctx.strokeStyle = handbrake ? '#ef4444' : '#3f3f46'; ctx.lineWidth = 2; ctx.stroke();
  ctx.font = 'bold 14px monospace'; ctx.fillStyle = handbrake ? '#fecaca' : '#52525b';
  ctx.fillText('P', 280, 159);

  const leftOn = signal === 'left' && blinkOn;
  const rightOn = signal === 'right' && blinkOn;
  ctx.beginPath(); ctx.moveTo(62, 18); ctx.lineTo(30, 30); ctx.lineTo(62, 42); ctx.closePath();
  ctx.fillStyle = leftOn ? '#fbbf24' : '#3f3f46'; ctx.fill();
  ctx.beginPath(); ctx.moveTo(498, 18); ctx.lineTo(530, 30); ctx.lineTo(498, 42); ctx.closePath();
  ctx.fillStyle = rightOn ? '#fbbf24' : '#3f3f46'; ctx.fill();
}

// ---------- DOM ----------
const homeScreenEl = $('home-screen');
const statCarEl = $('stat-car'), topGearEl = $('top-gear');
const topSpeedEl = $('top-speed'), topUnitEl = $('top-unit');
const statDistEl = $('stat-dist'), statNoStallEl = $('stat-nostall');
const badgeHandbrakeEl = $('badge-handbrake'), hintTextEl = $('hint-text');
const btnStartEl = $('btn-start'), btnHandbrakeEl = $('btn-handbrake');
const btnAutoDriveEl = $('menu-auto'), btnSoundEl = $('menu-sound');
const btnResetEl = $('menu-reset'), btnSteerModeEl = $('btn-steer-mode');
const btnMoreEl = $('btn-more'), menuExtraEl = $('menu-extra');
const rpmFillEl = $('rpm-fill'), hitBorderEl = $('hit-border');
const hShifter = $('h-shifter'), shifterKnob = $('shifter-knob');
const steerButtonsWrap = $('steer-buttons'), wheelOverlay = $('wheel-overlay');
const homeDraft = { track: 'range', weather: 'clear-day', auto: 'manual', unit: 'kmh' };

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
  const fogNear = state.weather === 'fog' ? 18 : q.fogNear;
  const fogFar = state.weather === 'fog' ? 95 : q.fogFar;
  scene.fog = new THREE.Fog(scene.background.getHex(), fogNear, fogFar);
  const treesOn = settings.trees !== 'Выкл';
  billboards.forEach((t) => { t.visible = treesOn; });
  rearCanvas.style.display = q.mirrors ? 'block' : 'none';
  leftCanvas.style.display = q.mirrors ? 'block' : 'none';
  setText(topUnitEl, state.unit === 'mph' ? 'mph' : 'км/ч');
  setText(statCarEl, CAR_SPECS.vaz2107.name);
  if (state.engineRunning && state.gear === 'N') state.rpm = CAR_SPECS.vaz2107.idleRpm;
}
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
  const map = { 'set-sound': settings.sound, 'set-units': settings.units, 'set-steer': settings.steer,
    'set-auto': settings.auto, 'set-quality': settings.quality, 'set-trees': settings.trees };
  Object.entries(map).forEach(([id, v]) => {
    const b = $(id); if (!b) return;
    b.textContent = v;
    b.classList.toggle('on', v !== DEFAULT_SETTINGS[Object.keys(DEFAULT_SETTINGS).find((k) => DEFAULT_SETTINGS[k] === v)] || false);
  });
}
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
    settings[key] = list[(list.indexOf(settings[key]) + 1) % list.length];
    saveSettings(); applySettings();
  });
});

on($('btn-launch-game'), 'click', async () => {
  Object.assign(state, { weather: homeDraft.weather, autoDrive: settings.auto === 'Автополоса', unit: settings.units === 'mph' ? 'mph' : 'kmh' });
  applyEnvironmentSettings();
  if (homeScreenEl) homeScreenEl.classList.add('hidden');
  await safeAudioInit();
  syncEngineAndBrakeButtons();
});
on($('btn-home'), 'pointerdown', (e) => { e.preventDefault(); if (homeScreenEl) homeScreenEl.classList.remove('hidden'); });
on(btnMoreEl, 'pointerdown', (e) => { e.preventDefault(); if (menuExtraEl) menuExtraEl.classList.toggle('open'); });
on($('btn-camera'), 'pointerdown', (e) => { e.preventDefault(); showTempHint('Скоро'); });
on($('btn-pause'), 'pointerdown', (e) => { e.preventDefault(); showTempHint('Скоро'); });

async function safeAudioInit() { try { await initEngineAudio(); } catch (e) { console.warn('Звук не инициализирован', e); } }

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
  if (g === state.gear || state.shiftTimer > 0) return;
  if (pedals.clutch < CLUTCH_SHIFT_MIN) { showTempHint('Выжми сцепление, чтобы переключить передачу!', true); return; }
  state.gear = g;
  state.shiftTimer = SHIFT_PAUSE;
  setText(topGearEl, g);
  gearNodes.forEach((n) => n.classList.toggle('active', n.dataset.gear === g));
}

let shifterPtr = null;
const SHIFTER_HIT_R = 22;
function nodeCenterInShifter(node) {
  const box = hShifter.getBoundingClientRect(), r = node.getBoundingClientRect();
  return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
}
function moveKnob(x, y) { if (shifterKnob) shifterKnob.style.transform = `translate(${x - 12}px, ${y - 12}px)`; }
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
function localPoint(e) { const box = hShifter.getBoundingClientRect(); return { x: e.clientX - box.left, y: e.clientY - box.top }; }
on(hShifter, 'pointerdown', (e) => { e.preventDefault(); shifterPtr = e.pointerId; hShifter.setPointerCapture(shifterPtr); const p = localPoint(e); moveKnob(p.x, p.y); });
on(hShifter, 'pointermove', (e) => { if (e.pointerId !== shifterPtr) return; const p = localPoint(e); moveKnob(p.x, p.y); });
on(hShifter, 'pointerup', (e) => {
  if (e.pointerId !== shifterPtr) return;
  shifterPtr = null;
  const p = localPoint(e), node = gearAtPoint(p.x, p.y), before = state.gear;
  if (node) { const target = node.dataset.gear; setGear(target); snapKnobToGear(state.gear === target ? target : before); }
  else snapKnobToGear(before);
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
  if (state.engineRunning) { state.engineRunning = false; state.rpm = 0; }
  else if (state.gear === 'N' || pedals.clutch > CLUTCH_SHIFT_MIN) { state.engineRunning = true; state.stalled = false; state.rpm = CAR_SPECS.vaz2107.idleRpm + 80; }
  else showTempHint('Для запуска выжми сцепление или поставь N', true);
  syncEngineAndBrakeButtons();
});
on(btnHandbrakeEl, 'pointerdown', (e) => { e.preventDefault(); state.handbrake = !state.handbrake; syncEngineAndBrakeButtons(); });
on(btnAutoDriveEl, 'pointerdown', (e) => {
  e.preventDefault(); state.autoDrive = !state.autoDrive;
  settings.auto = state.autoDrive ? 'Автополоса' : 'Ручное'; saveSettings(); applySettings();
});
on(btnSoundEl, 'pointerdown', async (e) => {
  e.preventDefault(); await safeAudioInit();
  const on2 = !getEngineAudio().enabled;
  setEngineSoundEnabled(on2); settings.sound = on2 ? 'Вкл' : 'Выкл'; saveSettings(); applySettings();
});
on(btnResetEl, 'pointerdown', (e) => {
  e.preventDefault();
  const s = centerAt(0);
  Object.assign(state, { x: s.x, y: s.y, z: s.z, yaw: s.heading, pitch: 0, vx: 0, vz: 0, steerAngle: 0, engineRunning: true, stalled: false,
    rpm: CAR_SPECS.vaz2107.idleRpm, handbrake: true, gear: 'N', shiftTimer: 0, dist: 0, lateral: 0,
    noStallMeters: 0, totalMeters: 0, finished: false, stallPoint: 0, signal: 'off' });
  setText(topGearEl, 'N');
  gearNodes.forEach((n) => n.classList.toggle('active', n.dataset.gear === 'N'));
  snapKnobToGear('N'); syncEngineAndBrakeButtons();
});

function applySteerMode() {
  const isWheel = state.steerMode === 'wheel';
  if (steerButtonsWrap) steerButtonsWrap.style.display = isWheel ? 'none' : 'flex';
  if (wheelOverlay) wheelOverlay.classList.toggle('visible', isWheel);
  setText(btnSteerModeEl, isWheel ? 'РУЛЬ' : 'КНОПКИ');
}
applySteerMode();
on(btnSteerModeEl, 'pointerdown', (e) => {
  e.preventDefault();
  state.steerMode = state.steerMode === 'buttons' ? 'wheel' : 'buttons';
  settings.steer = state.steerMode === 'buttons' ? 'КНОПКИ' : 'РУЛЬ';
  saveSettings(); applySteerMode();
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

// ---------- ФИЗИКА ----------
const _tmpV = new THREE.Vector3();
function stepPhysics(dt) {
  const spec = CAR_SPECS.vaz2107;
  state.hitCooldown = Math.max(0, state.hitCooldown - dt);
  state.shiftTimer = Math.max(0, state.shiftTimer - dt);
  tempHintTimer = Math.max(0, tempHintTimer - dt);
  blinkT += dt;
  if (blinkT > 0.45) { blinkT = 0; blinkOn = !blinkOn; }

  if (state.autoDrive) {
    const target = THREE.MathUtils.clamp(-state.lateral * 0.12 - state.yaw * 0.9, -maxSteerRad * 0.35, maxSteerRad * 0.35);
    state.steerAngle += (target - state.steerAngle) * Math.min(1, 2.5 * dt);
  } else {
    const sp = THREE.MathUtils.degToRad(58);
    if (keyInput.left && !keyInput.right) state.steerAngle = Math.min(maxSteerRad, state.steerAngle + sp * dt);
    else if (keyInput.right && !keyInput.left) state.steerAngle = Math.max(-maxSteerRad, state.steerAngle - sp * dt);
  }

  const wheelVisualRot = (state.steerAngle / maxSteerRad) * THREE.MathUtils.degToRad(380);
  if (steerPivot) steerPivot.rotation[STEER_AXIS] = STEER_SIGN * wheelVisualRot;
  if (wheelOverlay) wheelOverlay.style.transform = `rotate(${-THREE.MathUtils.radToDeg(wheelVisualRot)}deg)`;

  const clutchPos = pedals.clutch;
  let engagement = 0;
  if (clutchPos <= CLUTCH_BITE_START) engagement = 1;
  else if (clutchPos < CLUTCH_BITE_END) {
    const t = (CLUTCH_BITE_END - clutchPos) / (CLUTCH_BITE_END - CLUTCH_BITE_START);
    engagement = t * t * (3 - 2 * t);
  }
  const effEngagement = state.shiftTimer > 0 ? 0 : engagement;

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
      state.engineRunning = false; state.stalled = true; state.rpm = 0;
      state.stallPoint = state.dist;
      syncEngineAndBrakeButtons();
      showTempHint('Двигатель заглох под нагрузкой сцепления!', true);
    }
  }

  const driveForce = wheelDriveTorque / spec.wheelRadius;
  const rollingRes = 0.014 * spec.mass * 9.81 * Math.tanh(vForward * 4);
  const aeroDrag = 0.5 * 1.225 * spec.dragArea * vForward * Math.abs(vForward);
  const slopeForce = spec.mass * 9.81 * centerAt(state.dist).grade;
  const brakeForce = totalBrake * spec.mass * 8.6;
  let netForce = driveForce - rollingRes - aeroDrag - slopeForce;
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

  let bestI = Math.max(0, Math.floor(state.dist / STEP) - 5), bestD = Infinity;
  for (let i = bestI; i < Math.min(centerline.length, bestI + 40); i++) {
    const p = centerline[i];
    const d = Math.hypot(state.x - p.x, state.z - p.z);
    if (d < bestD) { bestD = d; bestI = i; }
  }
  const axis = centerline[bestI];
  state.dist = axis.dist;
  const ax = Math.cos(axis.heading), az = Math.sin(axis.heading);
  state.lateral = (state.x - axis.x) * ax + (state.z - axis.z) * az;

  const limit = ROAD_W / 2 - spec.width * 0.45 + 2.4;
  if (Math.abs(state.lateral) > limit) {
    const s = Math.sign(state.lateral);
    state.x -= ax * (state.lateral - s * limit);
    state.z -= az * (state.lateral - s * limit);
    state.vx = 0; state.vz = 0;
    if (state.hitCooldown <= 0 && hitBorderEl) {
      state.hitCooldown = 0.25;
      hitBorderEl.classList.add('active');
      setTimeout(() => hitBorderEl.classList.remove('active'), 150);
    }
  }

  const dDist = Math.hypot(state.x - prevX, state.z - prevZ);
  state.totalMeters += dDist;

  const here = centerAt(state.dist);
  state.y = here.y;
  state.pitch = Math.atan(here.grade);

  const toFinish = FINISH_DIST - state.dist;
  if (!state.finished && Math.abs(toFinish) < FINISH_ZONE_HALF && Math.abs(state.lateral) < ROAD_W / 2) {
    if (!state.engineRunning && state.gear === 'N' && state.handbrake) {
      state.finished = true;
      showTempHint('Парковка выполнена!', false);
    }
  }

  car.position.set(state.x, state.y, state.z);
  car.rotation.set(state.pitch, state.yaw, 0, 'YXZ');

  rearCam.position.set(state.x, state.y + 1.32, state.z);
  rearCam.lookAt(state.x - nFwdX * 30, state.y + 1.05, state.z - nFwdZ * 30);
  const lm = new THREE.Vector3(state.x - 0.96 * nRightX + 0.45 * nFwdX, state.y + 1.02, state.z - 0.96 * nRightZ + 0.45 * nFwdZ);
  leftCam.position.copy(lm);
  leftCam.lookAt(lm.x - nFwdX * 28 - nRightX * 3, state.y + 0.88, lm.z - nFwdZ * 28 - nRightZ * 3);

  if (settings.trees !== 'Выкл') {
    cabinCam.getWorldPosition(_tmpV);
    for (const t of billboards) {
      const dx = _tmpV.x - t.position.x;
      const dz = _tmpV.z - t.position.z;
      t.rotation.set(0, Math.atan2(dx, dz), 0);
    }
  }

  state.noStallMeters = state.engineRunning ? Math.max(0, state.dist - state.stallPoint) : 0;

  const speedMs = Math.hypot(state.vx, state.vz);
  state.speedMs = speedMs;
  const speedKmh = speedMs * 3.6;
  setText(topSpeedEl, Math.round(state.unit === 'mph' ? speedMs * 2.23694 : speedKmh));
  if (rpmFillEl) rpmFillEl.style.width = `${Math.min(100, (Math.round(state.rpm) / spec.redlineRpm) * 100)}%`;
  setText(statDistEl, `${(state.dist / 1000).toFixed(1)} / 10.0 км`);
  setText(statNoStallEl, `Без заглохания ${(state.noStallMeters / 1000).toFixed(1)} / 10.0 км`);

  drawDash(speedKmh, state.rpm, state.gear, state.handbrake, state.signal);

  updateEngineAudio(state.rpm, throttle, state.engineRunning, spec.redlineRpm);

  if (devPanel.style.display !== 'none') updateDevReadout();

  if (tempHintTimer > 0) {
    setText(hintTextEl, tempHintText);
    setClass(hintTextEl, 'warn', tempHintWarn);
  } else {
    setClass(hintTextEl, 'warn', false);
    if (!state.engineRunning) { setText(hintTextEl, 'Мотор заглушен — выжми сцепление (или N) и нажми START'); setClass(hintTextEl, 'warn', true); }
    else if (state.handbrake) setText(hintTextEl, 'Сними ручник (P), выжми сцепление и включи 1-ю передачу');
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