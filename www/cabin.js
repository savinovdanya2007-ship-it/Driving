import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Стартовые смещения (метры). Подгоняются по скрину из игры.
export const WHEEL_OFFSET = {
  vaz2107: new THREE.Vector3(-0.36, 0.92, -0.42),
  vaz2114: new THREE.Vector3(0, 0.71, -0.40)
};

const loader = new GLTFLoader();
const modelCache = new Map();

function showCabinInfo(text, warn = false) {
  const el = document.getElementById('hint-text');
  if (el) {
    el.textContent = text;
    el.classList.toggle('warn', warn);
  }
}

function loadModel(carId) {
  if (!modelCache.has(carId)) {
    modelCache.set(carId, new Promise((resolve) => {
      loader.load(
        `./assets/${carId}.glb`,
        (gltf) => {
          let meshes = 0;
          gltf.scene.traverse((o) => { if (o.isMesh) meshes++; });
          showCabinInfo(`${carId}: загружено мешей ${meshes}`);
          resolve(gltf.scene);
        },
        undefined,
        (err) => {
          showCabinInfo(`ОШИБКА ${carId}: ${err?.message || err}`, true);
          resolve(null);
        }
      );
    }));
  }
  return modelCache.get(carId);
}

export function buildCabin(carId, wheelPivot) {
  const cabin = new THREE.Group();
  cabin.name = `cabin_${carId}`;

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