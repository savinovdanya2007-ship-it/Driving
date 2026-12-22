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

// Ищем руль по точному имени из модели, а если его нет, по части имени
function findSteeringWheel(scene) {
  let wheel = scene.getObjectByName('Steering wheel_8');
  if (wheel) return wheel;
  let found = null;
  scene.traverse((o) => {
    if (!found && o.name && o.name.toLowerCase().includes('steering')) found = o;
  });
  return found;
}

const _spinQuat = new THREE.Quaternion();
const _spinAxisZ = new THREE.Vector3(0, 0, 1);

// Вращение руля вокруг его собственной оси (локальная Z пивота выровнена по нормали руля
// в buildCabin). Нельзя писать wheelPivot.rotation.z напрямую: Euler перезапишет базовый
// кватернион ориентации руля и руль снова начнёт кувыркаться.
export function applyWheelSpin(wheelPivot, angleRad) {
  if (!wheelPivot) return;
  const base = wheelPivot.userData.baseQuaternion;
  if (!base) { wheelPivot.rotation.z = angleRad; return; }
  _spinQuat.setFromAxisAngle(_spinAxisZ, angleRad);
  wheelPivot.quaternion.copy(base).multiply(_spinQuat);
}
// Возвращает группу кабины 2107. Модель добавляется, когда загрузится.
export function buildCabin(wheelPivot) {
  const cabin = new THREE.Group();
  cabin.name = 'cabin_vaz2107';

  loadModel().then((scene) => {
    if (!scene) return;
    cabin.clear();
    scene.rotation.y = MODEL_YAW;
    cabin.add(scene);
    const wheelMesh = findSteeringWheel(scene);
    if (wheelMesh && wheelPivot) {
      // Центр руля — центр его геометрии в координатах кабины, а не WHEEL_OFFSET на глаз.
      // Раньше меш выдёргивали с position=(0,0,0): центр вращения не совпадал с центром
      // руля, а rotation.z пивота крутил вокруг оси, не совпадающей с осью руля, —
      // руль болтало/орбитил вместо вращения вокруг ступицы.
      cabin.updateWorldMatrix(true, true);
      const worldBox = new THREE.Box3().setFromObject(wheelMesh);
      const invCabin = cabin.matrixWorld.clone().invert();
      const localBox = worldBox.clone().applyMatrix4(invCabin);
      const centre = localBox.getCenter(new THREE.Vector3());
      const size = localBox.getSize(new THREE.Vector3());
      // Ось руля — направление с наименьшей протяжённостью (толщина руля), к водителю (+Z).
      const normal = new THREE.Vector3(0, 0, 1);
      if (size.x <= size.y && size.x <= size.z) normal.set(1, 0, 0);
      else if (size.y <= size.z) normal.set(0, 1, 0);
      if (normal.dot(new THREE.Vector3(0, 0, 1)) < 0) normal.negate();
      let xAxis = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), normal);
      if (xAxis.lengthSq() < 1e-6) xAxis.set(1, 0, 0); else xAxis.normalize();
      const yAxis = new THREE.Vector3().crossVectors(normal, xAxis).normalize();
      xAxis = new THREE.Vector3().crossVectors(yAxis, normal).normalize();
      const basis = new THREE.Matrix4().makeBasis(xAxis, yAxis, normal);
      wheelPivot.clear();
      wheelPivot.position.copy(centre);
      wheelPivot.quaternion.setFromRotationMatrix(basis);
      wheelPivot.userData.baseQuaternion = wheelPivot.quaternion.clone();
      cabin.add(wheelPivot);
      cabin.updateWorldMatrix(true, true);
      // attach сохраняет мировую позу меша при угле 0 — картинка не меняется,
      // меняется только то, вокруг чего руль вращается дальше.
      wheelPivot.attach(wheelMesh);
    } else {
      showCabinInfo('Руль в модели не найден', true);
    }
    scene.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; } });
  });

  return cabin;
}