import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Стартовые смещения (метры). Подгоняются по скрину из игры.
export const WHEEL_OFFSET = {
  vaz2107: new THREE.Vector3(-0.36, 0.92, -0.42),
  vaz2114: new THREE.Vector3(0, 0.71, -0.40)
};

const loader = new GLTFLoader();
const modelCache = new Map();

// Временный вывод ошибки на экран, чтобы увидеть причину без консоли
function showCabinError(text) {
  const el = document.getElementById('hint-text');
  if (el) {
    el.textContent = 'ОШИБКА КАБИНЫ: ' + text;
    el.classList.add('warn');
  }
}

function loadModel(carId) {
  if (!modelCache.has(carId)) {
    modelCache.set(carId, new Promise((resolve) => {
      loader.load(
        `./assets/${carId}.glb`,
        (gltf) => resolve(gltf.scene),
        undefined,
        (err) => {
          showCabinError(`${carId}.glb не загрузился: ${err?.message || err}`);
          resolve(null);
        }
      );
    }));
  }
  return modelCache.get(carId);
}

function buildFallback2107(wheelPivot) {
  const g = new THREE.Group();
  const dashMat = new THREE.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.82 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.75 });
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.22, 0.46), dashMat);
  dash.position.set(0, 0.98, -0.78);
  const bezel = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.145, 0.13), darkMat);
  bezel.position.set(-0.36, 1.10, -0.66);
  g.add(dash, bezel);
  if (wheelPivot) {
    wheelPivot.clear();
    wheelPivot.position.copy(WHEEL_OFFSET.vaz2107);
    wheelPivot.rotation.set(-0.35, 0, 0);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.02, 12, 28), darkMat);
    wheelPivot.add(rim);
    g.add(wheelPivot);
  }
  return g;
}

export function buildCabin(carId, wheelPivot) {
  const cabin = new THREE.Group();
  cabin.name = `cabin_${carId}`;
  cabin.add(buildFallback2107(carId === 'vaz2107' ? wheelPivot : null));

  loadModel(carId).then((scene) => {
    if (!scene) return;
    cabin.clear();
    const wheelMesh = scene.getObjectByName('steering_wheel');
    if (wheelMesh && wheelPivot) {
      wheelPivot.clear();
      wheelPivot.position.copy(WHEEL_OFFSET[carId] || new THREE.Vector3());
      wheelPivot.rotation.set(-0.35, 0, 0);
      wheelMesh.removeFromParent();
      wheelMesh.position.set(0, 0, 0);
      wheelPivot.add(wheelMesh);
      cabin.add(wheelPivot);
    }
    scene.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
    cabin.add(scene);
  });

  return cabin;
}