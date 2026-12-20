import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Смещение руля ВАЗ-2107 (метры). Подгонять по скрину из игры.
export const WHEEL_OFFSET = new THREE.Vector3(-0.36, 0.92, -0.42);

// Поворот всей модели вокруг вертикальной оси (радианы). Меняется только здесь.
export const MODEL_YAW = Math.PI / 2;

const loader = new GLTFLoader();
let loadPromise = null;

function showCabinInfo(text, warn = false) {
  const el = document.getElementById('hint-text');
  if (el) {
    el.textContent = text;
    el.classList.toggle('warn', warn);
  }
}

function loadModel() {
  if (!loadPromise) {
    loadPromise = new Promise((resolve) => {
      loader.load(
        './assets/vaz2107.glb',
        (gltf) => {
          let meshes = 0;
          gltf.scene.traverse((o) => { if (o.isMesh) meshes++; });
          showCabinInfo(`vaz2107: загружено мешей ${meshes}`);
          resolve(gltf.scene);
        },
        undefined,
        (err) => {
          showCabinInfo(`ОШИБКА vaz2107: ${err?.message || err}`, true);
          resolve(null);
        }
      );
    });
  }
  return loadPromise;
}

// Возвращает группу кабины 2107. Модель добавляется, когда загрузится.
export function buildCabin(wheelPivot) {
  const cabin = new THREE.Group();
  cabin.name = 'cabin_vaz2107';

  loadModel().then((scene) => {
    if (!scene) return;
    cabin.clear();
    // Поворот модели, чтобы её перёд совпал с направлением движения в игре
    scene.rotation.y = MODEL_YAW;
    const wheelMesh = scene.getObjectByName('steering_wheel');
    if (wheelMesh && wheelPivot) {
      wheelPivot.clear();
      wheelPivot.position.copy(WHEEL_OFFSET);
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