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

function createClusterTexture(carId) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 320;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#14171c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#3a414d';
  ctx.lineWidth = 4;
  ctx.strokeRect(18, 18, canvas.width - 36, canvas.height - 36);

  const drawDial = (cx, cy, r, maxLabel, title) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = '#0b0d10';
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#7c8594';
    ctx.stroke();

    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
      const x1 = cx + Math.cos(a) * (r - 22);
      const y1 = cy + Math.sin(a) * (r - 22);
      const x2 = cx + Math.cos(a) * (r - 6);
      const y2 = cy + Math.sin(a) * (r - 6);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.strokeStyle = i >= 8 ? '#e05252' : '#d8dee9';
      ctx.lineWidth = i % 2 === 0 ? 4 : 2;
      ctx.stroke();
    }

    ctx.fillStyle = '#cfd6e0';
    ctx.font = '600 22px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(title, cx, cy + r * 0.55);
    ctx.fillText(maxLabel, cx, cy - 12);
  };

  if (carId === 'vaz2114') {
    drawDial(270, 165, 112, 'x1000', 'RPM');
    drawDial(560, 165, 118, 'km/h', 'ВАЗ-2114');
    ctx.fillStyle = '#1f2933';
    ctx.fillRect(735, 115, 120, 44);
    ctx.fillRect(735, 175, 120, 44);
  } else {
    drawDial(320, 165, 116, 'x100', 'ОБ/МИН');
    drawDial(640, 165, 116, 'КМ/Ч', '2107');
    ctx.fillStyle = '#2b303a';
    ctx.fillRect(90, 80, 90, 160);
    ctx.fillRect(820, 80, 110, 160);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const car = new THREE.Group();
scene.add(car);
const bodyPaintMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.35, roughness: 0.3 });
const chromeMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, metalness: 0.9, roughness: 0.18 });
const darkMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.75 });
const lampMat = new THREE.MeshStandardMaterial({ color: 0xfef9c3, emissive: 0xfef08a, emissiveIntensity: 0.45 });
const dashMat = new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.82, metalness: 0.08 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.75, metalness: 0.12 });
const glassMat = new THREE.MeshStandardMaterial({
  color: 0xa5d8ff, transparent: true, opacity: 0.12, roughness: 0.1, metalness: 0.2,
  side: THREE.DoubleSide, depthWrite: false
});

const front2107Group = new THREE.Group();
const hood2107 = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.08, 1.32), bodyPaintMat); hood2107.position.set(0, 0.85, -1.36);
const hoodRidgeL = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 1.28), chromeMat); hoodRidgeL.position.set(-0.36, 0.9, -1.36);
const hoodRidgeR = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 1.28), chromeMat); hoodRidgeR.position.set(0.36, 0.9, -1.36);
const grille2107 = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.24, 0.08), chromeMat); grille2107.position.set(0, 0.72, -2.01);
for (let i = -3; i <= 3; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.1), darkMat); s.position.set(i * 0.18, 0.72, -2.01); front2107Group.add(s); }
const bumper2107 = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.14, 0.22), darkMat); bumper2107.position.set(0, 0.48, -2.06);
const hl2107L = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.07), lampMat); hl2107L.position.set(-0.62, 0.72, -2.02);
const hl2107R = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.07), lampMat); hl2107R.position.set(0.62, 0.72, -2.02);
front2107Group.add(hood2107, hoodRidgeL, hoodRidgeR, grille2107, bumper2107, hl2107L, hl2107R);
car.add(front2107Group);

const front2114Group = new THREE.Group();
const hood2114 = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.08, 1.38), bodyPaintMat); hood2114.position.set(0, 0.75, -1.36); hood2114.rotation.x = 0.15;
const beak2114 = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.12, 0.28), bodyPaintMat); beak2114.position.set(0, 0.62, -1.95); beak2114.rotation.x = 0.3;
const intake2114 = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.12, 0.1), darkMat); intake2114.position.set(0, 0.5, -2.02);
const bumper2114 = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.16, 0.24), bodyPaintMat); bumper2114.position.set(0, 0.43, -2.04);
const hl2114L = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.09), lampMat); hl2114L.position.set(-0.56, 0.68, -1.94); hl2114L.rotation.y = 0.24;
const hl2114R = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.08, 0.09), lampMat); hl2114R.position.set(0.56, 0.68, -1.94); hl2114R.rotation.y = -0.24;
front2114Group.add(hood2114, beak2114, intake2114, bumper2114, hl2114L, hl2114R);
car.add(front2114Group);

const cabinGroup = new THREE.Group();
car.add(cabinGroup);
const clusterMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.15), new THREE.MeshBasicMaterial({ color: 0x14171c }));

const cabinWheelPivot = new THREE.Group();
cabinWheelPivot.position.set(-0.36, 0.92, -0.42);
cabinWheelPivot.rotation.x = -0.42;
car.add(cabinWheelPivot);

function addBar(group, a, b, thick, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const bar = new THREE.Mesh(new THREE.BoxGeometry(thick, len, thick), mat);
  bar.position.copy(a).add(b).multiplyScalar(0.5);
  bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
  group.add(bar);
  return bar;
}

let builtCabinCar = null;
function buildCabin(carId) {
  if (builtCabinCar === carId) return;
  builtCabinCar = carId;
  const is2107 = carId === 'vaz2107';
  cabinGroup.clear();
  cabinWheelPivot.clear();

  if (clusterMesh.material.map) clusterMesh.material.map.dispose();
  clusterMesh.material.map = createClusterTexture(carId);
  clusterMesh.material.needsUpdate = true;

  const dashH = is2107 ? 0.2 : 0.26;
  const dashTop = is2107 ? 0.84 : 0.88;
  const dashDepth = 0.42;
  const dashFront = -0.5;
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.56, dashH, dashDepth), dashMat);
  dash.position.set(0, dashTop - dashH / 2, dashFront - dashDepth / 2);
  cabinGroup.add(dash);

  const binnacleY = dashTop + 0.08;
  const binnacle = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.2, 0.2), trimMat);
  binnacle.position.set(-0.36, binnacleY, dashFront - 0.1);
  cabinGroup.add(binnacle);
  clusterMesh.position.set(-0.36, binnacleY, dashFront - 0.005);
  cabinGroup.add(clusterMesh);

  if (!is2107) {
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.06, 0.22), dashMat);
    visor.position.set(-0.36, binnacleY + 0.13, dashFront - 0.11);
    cabinGroup.add(visor);
  }

  const console_ = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.22, 0.4), trimMat);
  console_.position.set(0.14, dashTop - 0.1, dashFront - 0.2);
  cabinGroup.add(console_);
  const radio = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.09, 0.02), darkMat);
  radio.position.set(0.14, dashTop - 0.03, dashFront - 0.01);
  cabinGroup.add(radio);

  const pillarTop = 1.42;
  [-0.7, 0.7].forEach((x) => {
    addBar(cabinGroup, new THREE.Vector3(x, dashTop, -0.5), new THREE.Vector3(x, pillarTop, -1.2), 0.05, trimMat);
  });

  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.06, 1.1), trimMat);
  roof.position.set(0, pillarTop + 0.03, -0.75);
  cabinGroup.add(roof);

  const glassDir = new THREE.Vector3(0, pillarTop - dashTop, -0.7).normalize();
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.92), glassMat);
  glass.position.set(0, (dashTop + pillarTop) / 2, -0.85);
  glass.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), glassDir);
  cabinGroup.add(glass);

  const rearMirrorMount = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.08, 0.02), trimMat);
  rearMirrorMount.position.set(0, pillarTop - 0.04, -1.0);
  cabinGroup.add(rearMirrorMount);
  const rearMirror = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.07, 0.03), trimMat);
  rearMirror.position.set(0, pillarTop - 0.12, -1.02);
  cabinGroup.add(rearMirror);

  [-1, 1].forEach((side) => {
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.18), bodyPaintMat);
    door.position.set(side * 0.92, 1.0, -0.35);
    cabinGroup.add(door);
    addBar(cabinGroup, new THREE.Vector3(side * 0.72, 0.98, -0.45), new THREE.Vector3(side * 0.88, 0.99, -0.38), 0.02, trimMat);
  });

  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 12, 32), darkMat);
  cabinWheelPivot.add(rim);
  const spokeAngles = is2107 ? [0, Math.PI, -Math.PI / 2] : [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  spokeAngles.forEach((ang) => {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.035, 0.02), darkMat);
    spoke.position.set(Math.cos(ang) * 0.095, Math.sin(ang) * 0.095, 0);
    spoke.rotation.z = ang;
    cabinWheelPivot.add(spoke);
  });
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 16), trimMat);
  hub.rotation.x = Math.PI / 2;
  cabinWheelPivot.add(hub);
  const emblem = new THREE.Mesh(new THREE.CircleGeometry(0.03, 16), chromeMat);
  emblem.position.z = 0.02;
  cabinWheelPivot.add(emblem);
  const markMesh = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.05, 0.04), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
  markMesh.position.set(0, 0.18, 0);
  cabinWheelPivot.add(markMesh);
}
buildCabin('vaz2107');

const gltfLoader = new GLTFLoader();
const glbSlots = { vaz2107: null, vaz2114: null };
['vaz2107', 'vaz2114'].forEach((id) => {
  gltfLoader.load(`./assets/${id}.glb`, (gltf) => {
    gltf.scene.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    gltf.scene.visible = false;
    car.add(gltf.scene);
    glbSlots[id] = gltf.scene;
    applyCarModel(state.carId);
  }, undefined, () => {});
});

function applyCarModel(carId) {
  buildCabin(carId);
  const is2107 = carId === 'vaz2107';
  const hasGlb = Boolean(glbSlots[carId]);
  front2107Group.visible = is2107 && !hasGlb;
  front2114Group.visible = !is2107 && !hasGlb;
  if (glbSlots.vaz2107) glbSlots.vaz2107.visible = is2107;
  if (glbSlots.vaz2114) glbSlots.vaz2114.visible = !is2107;
  bodyPaintMat.color.setHex(is2107 ? 0xe2e8f0 : 0x60a5fa);
}

const $ = (id) => document.getElementById(id);
const on = (el, ev, fn) => { if (el) el.addEventListener(ev, fn); };
const setText = (el, t) => { if (el) el.textContent = t; };
const setClass = (el, cls, on_) => { if (el) el.classList.toggle(cls, on_); };

const maxSteerRad = THREE.MathUtils.degToRad(34);
const TWO_PI = Math.PI * 2;
const state = {
  carId: 'vaz2107', x: -2.1, z: 55, yaw: 0, vx: 0, vz: 0, steerAngle: 0,
  gear: 'N', engineRunning: true, stalled: false, rpm: 900, handbrake: true,
  totalMeters: 0, noStallMeters: 0, hitCooldown: 0, steerMode: 'buttons',
  autoDrive: false, track: 'range', weather: 'clear-day', unit: 'kmh'
};
const pedals = { clutch: 0, brake: 0, gas: 0 };
const keyInput = { left: false, right: false, clutch: false, brake: false, gas: false };
let movingTime = 0;

const homeScreenEl = $('home-screen');
const homeSelectedLabelEl = $('home-selected-label');
const statCarEl = $('stat-car'), topGearEl = $('top-gear');
const topSpeedEl = $('top-speed'), topUnitEl = $('top-unit');
const dashGearEl = $('dash-gear'), dashSpeedEl = $('dash-speed');
const statDistEl = $('stat-dist'), statNoStallEl = $('stat-nostall');
const badgeHandbrakeEl = $('badge-handbrake'), hintTextEl = $('hint-text');
const hintBannerEl = $('hint-banner');
const btnStartEl = $('btn-start'), btnHandbrakeEl = $('btn-handbrake');
const btnAutoDriveEl = $('menu-auto'), btnSoundEl = $('menu-sound');
const btnResetEl = $('menu-reset'), btnSteerModeEl = $('btn-steer-mode');
const btnMoreEl = $('btn-more'), menuExtraEl = $('menu-extra');
const hitBorderEl = $('hit-border');

const homeDraft = { carId: 'vaz2107', track: 'range', weather: 'clear-day', auto: 'manual', unit: 'kmh' };
const trackNames = { range: 'Автодром', highway: 'Трасса', country: 'Сельская дорога' };
const refreshHomeLabel = () => setText(homeSelectedLabelEl, `Выбрано: ${CAR_SPECS[homeDraft.carId].name} · ${trackNames[homeDraft.track]}`);

document.querySelectorAll('#home-car-grid .car-card').forEach((b) => on(b, 'click', () => {
  document.querySelectorAll('#home-car-grid .car-card').forEach((x) => x.classList.remove('selected'));
  b.classList.add('selected'); homeDraft.carId = b.dataset.car; applyCarModel(homeDraft.carId); refreshHomeLabel();
}));
[['#home-track-grid .pick-btn', 'track'], ['#home-weather-grid .pick-btn', 'weather'], ['#home-auto-grid .pick-btn', 'auto'], ['#home-unit-grid .pick-btn', 'unit']].forEach(([sel, key]) => {
  document.querySelectorAll(sel).forEach((b) => on(b, 'click', () => {
    document.querySelectorAll(sel).forEach((x) => x.classList.remove('selected'));
    b.classList.add('selected'); homeDraft[key] = b.dataset[key]; refreshHomeLabel();
  }));
});

function applyEnvironmentSettings() {
  if (state.weather === 'clear-day') { scene.background.setHex(0x7dd3fc); scene.fog = new THREE.Fog(0xbae6fd, 85, 290); hemiLight.intensity = 1.2; sunLight.intensity = 1.5; }
  else if (state.weather === 'fog') { scene.background.setHex(0xcbd5e1); scene.fog = new THREE.Fog(0xcbd5e1, 18, 95); hemiLight.intensity = 0.85; sunLight.intensity = 0.75; }
  else { scene.background.setHex(0x0f172a); scene.fog = new THREE.Fog(0x0f172a, 35, 150); hemiLight.intensity = 0.45; sunLight.intensity = 0.35; }
  sceneryTrees.forEach((t, i) => { t.visible = state.track === 'range' ? i % 2 === 0 : true; });
  const spec = CAR_SPECS[state.carId];
  setText(topUnitEl, state.unit === 'mph' ? 'mph' : 'км/ч');
  setText(statCarEl, spec.name);
  if (state.engineRunning && state.gear === 'N') state.rpm = spec.idleRpm;
  applyCarModel(state.carId);
}

on($('btn-launch-game'), 'click', async () => {
  await initEngineAudio();
  Object.assign(state, { carId: homeDraft.carId, track: homeDraft.track, weather: homeDraft.weather, autoDrive: homeDraft.auto === 'auto', unit: homeDraft.unit });
  applyEnvironmentSettings(); loadCarSounds(state.carId); syncEngineAndBrakeButtons(); if (homeScreenEl) homeScreenEl.classList.add('hidden');
});
on($('btn-home'), 'pointerdown', (e) => { e.preventDefault(); if (homeScreenEl) homeScreenEl.classList.remove('hidden'); });
on(btnMoreEl, 'pointerdown', (e) => { e.preventDefault(); if (menuExtraEl) menuExtraEl.classList.toggle('open'); });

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
  on(box, 'pointerdown', async (e) => { e.preventDefault(); await initEngineAudio(); ptr = e.pointerId; box.setPointerCapture(ptr); upd(e); });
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
  if (g !== 'N' && state.gear !== g && pedals.clutch < 0.45) { showTempHint('Выжми сцепление перед включением передачи!', true); return; }
  state.gear = g; setText(topGearEl, g); setText(dashGearEl, g);
  gearNodes.forEach((n) => n.classList.toggle('active', n.dataset.gear === g));
}
const hShifter = $('h-shifter');
let shifterPtr = null;
const pickGear = (x, y) => {
  let best = null, bd = 42;
  for (const n of gearNodes) { const r = n.getBoundingClientRect(), d = Math.hypot(x - (r.left + r.width / 2), y - (r.top + r.height / 2)); if (d < bd) { bd = d; best = n.dataset.gear; } }
  if (best) setGear(best);
};
on(hShifter, 'pointerdown', (e) => { e.preventDefault(); shifterPtr = e.pointerId; hShifter.setPointerCapture(shifterPtr); pickGear(e.clientX, e.clientY); });
on(hShifter, 'pointermove', (e) => { if (e.pointerId === shifterPtr) pickGear(e.clientX, e.clientY); });
on(hShifter, 'pointerup', (e) => { if (e.pointerId === shifterPtr) shifterPtr = null; });

function syncEngineAndBrakeButtons() {
  setClass(btnStartEl, 'active-green', state.engineRunning); setClass(btnStartEl, 'active-orange', !state.engineRunning);
  setClass(btnHandbrakeEl, 'active-orange', state.handbrake); setClass(badgeHandbrakeEl, 'hidden', !state.handbrake);
  setClass(btnAutoDriveEl, 'active-blue', state.autoDrive); setText(btnAutoDriveEl, state.autoDrive ? '🤖 АВТО: ВКЛ' : '🤖 АВТО: ВЫКЛ');
  setClass(btnSoundEl, 'active-green', engineAudio.enabled); setClass(btnSoundEl, 'active-orange', !engineAudio.enabled);
  setText(btnSoundEl, engineAudio.enabled ? '🔊 ЗВУК' : '🔇 ТИХО');
}
syncEngineAndBrakeButtons();

on(btnStartEl, 'pointerdown', async (e) => {
  e.preventDefault(); await initEngineAudio();
  const spec = CAR_SPECS[state.carId];
  if (state.engineRunning) { state.engineRunning = false; state.rpm = 0; }
  else if (state.gear === 'N' || pedals.clutch > 0.55) { state.engineRunning = true; state.stalled = false; state.rpm = spec.idleRpm + 80; }
  else showTempHint('Для запуска выжми сцепление или поставь N', true);
  syncEngineAndBrakeButtons();
});
on(btnHandbrakeEl, 'pointerdown', (e) => { e.preventDefault(); state.handbrake = !state.handbrake; syncEngineAndBrakeButtons(); });
on(btnAutoDriveEl, 'pointerdown', (e) => { e.preventDefault(); state.autoDrive = !state.autoDrive; syncEngineAndBrakeButtons(); });
on(btnSoundEl, 'pointerdown', async (e) => { e.preventDefault(); await initEngineAudio(); engineAudio.enabled = !engineAudio.enabled; syncEngineAndBrakeButtons(); });
on(btnResetEl, 'pointerdown', (e) => {
  e.preventDefault();
  const spec = CAR_SPECS[state.carId];
  Object.assign(state, { x: -2.1, z: 55, yaw: 0, vx: 0, vz: 0, steerAngle: 0, engineRunning: true, stalled: false, rpm: spec.idleRpm, handbrake: true, gear: 'N' });
  setGear('N'); syncEngineAndBrakeButtons();
});

const steerButtonsWrap = $('steer-buttons'), wheelOverlay = $('wheel-overlay');
on(btnSteerModeEl, 'pointerdown', (e) => {
  e.preventDefault(); state.steerMode = state.steerMode === 'buttons' ? 'wheel' : 'buttons';
  const isWheel = state.steerMode === 'wheel';
  if (steerButtonsWrap) steerButtonsWrap.style.display = isWheel ? 'none' : 'flex';
  if (wheelOverlay) wheelOverlay.classList.toggle('visible', isWheel);
  setText(btnSteerModeEl, isWheel ? '⚙ РУЛЬ' : '⚙ КНОПКИ');
});

function bindHold(id, k) {
  const el = $(id);
  if (!el) return;
  on(el, 'pointerdown', async (e) => { e.preventDefault(); await initEngineAudio(); keyInput[k] = true; el.classList.add('pressed'); });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => on(el, ev, (e) => { e.preventDefault(); keyInput[k] = false; el.classList.remove('pressed'); }));
}
bindHold('btn-left', 'left'); bindHold('btn-right', 'right');

let wheelPtr = null, lastWheelAngle = 0;
on(wheelOverlay, 'pointerdown', async (e) => {
  e.preventDefault(); await initEngineAudio(); wheelPtr = e.pointerId; wheelOverlay.setPointerCapture(wheelPtr);
  const r = wheelOverlay.getBoundingClientRect();
  lastWheelAngle = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
});
on(wheelOverlay, 'pointermove', (e) => {
  if (e.pointerId !== wheelPtr) return;
  const r = wheelOverlay.getBoundingClientRect(), a = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
  let d = a - lastWheelAngle; if (d > Math.PI) d -= TWO_PI; if (d < -Math.PI) d += TWO_PI; lastWheelAngle = a;
  state.steerAngle = THREE.MathUtils.clamp(state.steerAngle - d * 0.24, -maxSteerRad, maxSteerRad);
});
on(wheelOverlay, 'pointerup', (e) => { if (e.pointerId === wheelPtr) wheelPtr = null; });

function stepPhysics(dt) {
  const spec = CAR_SPECS[state.carId];
  state.hitCooldown = Math.max(0, state.hitCooldown - dt);
  tempHintTimer = Math.max(0, tempHintTimer - dt);

  if (state.autoDrive) {
    const laneX = state.x > 0.2 ? 2.1 : -2.1;
    const targetSteer = THREE.MathUtils.clamp((THREE.MathUtils.clamp((laneX - state.x) * 0.22, -0.24, 0.24) - state.yaw) * 1.45, -maxSteerRad * 0.65, maxSteerRad * 0.65);
    state.steerAngle += (targetSteer - state.steerAngle) * Math.min(1, 8 * dt);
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
  if (clutchPos <= 0.30) engagement = 1;
  else if (clutchPos < 0.60) { const t = (0.60 - clutchPos) / 0.30; engagement = t * t * (3 - 2 * t); }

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
  } else if (totalRatio === 0 || engagement < 0.02) {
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
      const cap = spec.maxClutchTorque * engagement;
      const clutchTorque = THREE.MathUtils.clamp((engineOmega - transOmega) * 16.0 * engagement, -cap, cap);
      engineOmega = Math.max(0, engineOmega + ((engineTorque - clutchTorque) / spec.flywheelInertia) * subDt);
      wheelDriveTorque += (clutchTorque * totalRatio * 0.91) / subSteps;
    }
    state.rpm = (engineOmega * 60) / TWO_PI;
    if (state.rpm < spec.stallRpm) {
      state.engineRunning = false; state.stalled = true; state.rpm = 0; state.noStallMeters = 0;
      syncEngineAndBrakeButtons(); showTempHint('Двигатель заглох под нагрузкой сцепления!', true);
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
    if (state.hitCooldown <= 0 && hitBorderEl) { state.hitCooldown = 0.25; hitBorderEl.classList.add('active'); setTimeout(() => hitBorderEl.classList.remove('active'), 150); }
  }

  const dDist = Math.hypot(state.x - prevX, state.z - prevZ);
  state.totalMeters += dDist; if (state.engineRunning) state.noStallMeters += dDist;
  if (state.z < -175) state.z += 340; if (state.z > 175) state.z -= 340;

  car.position.set(state.x, 0, state.z); car.rotation.y = state.yaw;

  const seatLat = 0.36, seatFwd = -0.10, seatH = 1.13;
  cabinCam.position.set(
    state.x - seatLat * nRightX + seatFwd * nFwdX,
    seatH,
    state.z - seatLat * nRightZ + seatFwd * nFwdZ
  );
  cabinCam.lookAt(
    cabinCam.position.x + nFwdX * 24,
    1.04,
    cabinCam.position.z + nFwdZ * 24
  );

  rearCam.position.set(state.x, 1.32, state.z); rearCam.lookAt(state.x - nFwdX * 30, 1.05, state.z - nFwdZ * 30);
  const lm = new THREE.Vector3(state.x - 0.96 * nRightX + 0.45 * nFwdX, 1.02, state.z - 0.96 * nRightZ + 0.45 * nFwdZ);
  leftCam.position.copy(lm); leftCam.lookAt(lm.x - nFwdX * 28 - nRightX * 3, 0.88, lm.z - nFwdZ * 28 - nRightZ * 3);

  const speedMs = Math.hypot(state.vx, state.vz);
  const speedDisp = Math.round(state.unit === 'mph' ? speedMs * 2.23694 : speedMs * 3.6);
  setText(topSpeedEl, speedDisp); setText(dashSpeedEl, speedDisp);
  setText(statDistEl, `${(state.totalMeters / 1000).toFixed(1)} км`);
  setText(statNoStallEl, `Без заглохания ${(state.noStallMeters / 1000).toFixed(1)} / 10.0 км`);

  movingTime = speedDisp > 3 ? movingTime + dt : 0;
  setClass(hintBannerEl, 'hidden', movingTime > 4 && tempHintTimer <= 0);

  updateEngineAudio(state.rpm, throttle, engagement, state.engineRunning, state.carId);
  if (tempHintTimer > 0) { setText(hintTextEl, tempHintText); setClass(hintTextEl, 'warn', tempHintWarn); }
  else {
    setClass(hintTextEl, 'warn', false);
    if (!state.engineRunning) { setText(hintTextEl, 'Мотор заглушен — выжми сцепление (или N) и нажми START'); setClass(hintTextEl, 'warn', true); }
    else if (state.handbrake) setText(hintTextEl, 'Сними ручник (P), выжми сцепление и включи 1-ю передачу');
    else if (state.gear === 'N') setText(hintTextEl, 'Выжми сцепление и включи 1-ю передачу');
    else setText(hintTextEl, `${spec.name} · Передача ${state.gear}${state.autoDrive ? ' · АВТО' : ''}`);
  }
}

let lastTime = performance.now();
function animate(now) {
  const dt = Math.min(0.05, (now - lastTime) / 1000); lastTime = now;
  stepPhysics(dt);
  renderer.render(scene, cabinCam); rearRenderer.render(scene, rearCam); leftRenderer.render(scene, leftCam);
  requestAnimationFrame(animate);
}
requestAnimationFrame(animate);

window.addEventListener('resize', () => {
  cabinCam.aspect = window.innerWidth / window.innerHeight; cabinCam.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight); syncMirrorSizes();
  ['clutch', 'brake', 'gas'].forEach(renderPedalVisual);
});