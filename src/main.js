import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import './style.css';
import { resolveOrnament } from './ornaments.js';
import { OrbitController } from './orbit.js';
import { mountSnow } from './snow.js';

const DEG = Math.PI / 180;
const ORBIT_LIMIT_DEG = 35;
const DEFAULT_YAW_DEG = 45;
const CAMERA_FOV = 36;
const GYRO_HINT = 'Держите телефон на расстоянии вытянутой руки и слегка наклоняйте его.';
const POINTER_HINT = 'Вращайте шарик пальцем или мышью.';

const stage = document.getElementById('stage');
const snowCanvas = document.getElementById('snow');
const glCanvas = document.getElementById('gl');
const frameElement = document.querySelector('.window-frame');
const backdropElement = document.querySelector('.backdrop');

const gate = document.getElementById('gate');
const gateKicker = document.getElementById('gateKicker');
const gateTitle = document.getElementById('gateTitle');
const gateText = document.getElementById('gateText');
const startBtn = document.getElementById('startBtn');
const startLabel = document.getElementById('startLabel');
const gateStatus = document.getElementById('gateStatus');
const ornamentTitle = document.getElementById('ornamentTitle');
const resetBtn = document.getElementById('resetBtn');
const hint = document.getElementById('hint');
const toast = document.getElementById('toast');
const treeLink = document.getElementById('treeLink');

mountSnow(snowCanvas);

const { ornament, missingToken } = resolveOrnament();
let toastTimer = 0;

function showToast(message, timeout = 2600) {
  window.clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, timeout);
}

function hideToast() {
  window.clearTimeout(toastTimer);
  toast.hidden = true;
}

function showMissing(message, status) {
  stage.dataset.state = 'missing';
  gateKicker.textContent = 'Ой';
  gateTitle.textContent = 'Ссылка не найдена';
  gateText.textContent = message;
  startBtn.hidden = true;
  gateStatus.textContent = status;
  ornamentTitle.textContent = 'Шарик не найден';
  document.title = 'Ссылка не найдена';
  resetBtn.hidden = true;
  treeLink.disabled = true;
}

if (!ornament) {
  showMissing(
    'Кажется, ссылка неполная или устарела. Попросите новую — и шарик появится.',
    missingToken ? 'В ссылке нет секретного кода.' : 'Шарик по этой ссылке не найден.',
  );
} else {
  boot(ornament).catch((error) => {
    console.error(error);
    showMissing(
      'Не получилось открыть шарик. Обновите страницу или откройте ссылку в Safari.',
      'Ошибка загрузки. Попробуйте ещё раз.',
    );
  });
}

async function boot(ornamentData) {
  ornamentTitle.textContent = ornamentData.title;
  gateTitle.textContent = ornamentData.title;
  document.title = `${ornamentData.title} — Новый год`;

  if (ornamentData.author) {
    gateKicker.textContent = `Шарик от ${ornamentData.author}`;
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      antialias: false,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch (error) {
    console.error(error);
    showMissing(
      'Вашему браузеру не удалось показать трёхмерный шарик. Откройте ссылку в Safari на iPhone.',
      'WebGL недоступен.',
    );
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(CAMERA_FOV, window.innerWidth / window.innerHeight, 0.1, 100);
  const spark = new SparkRenderer({ renderer, blurAmount: 0 });
  scene.add(spark);

  const model = ornamentData.model ?? { radius: 1, center: [0, 0, 0], rotation: [0, 0, 0] };
  const radius = model.radius || 1;
  const target = new THREE.Vector3(...(model.center || [0, 0, 0]));
  const rotation = (model.rotation || [0, 0, 0]).map((value) => value * DEG);
  let cameraDistance = 7;

  const progressTotal = ornamentData.bytes || 0;
  let lastPercent = -1;

  function setProgress(loaded, total) {
    const knownTotal = total || progressTotal;
    if (!knownTotal) return;
    const percent = Math.min(99, Math.max(0, Math.round((loaded / knownTotal) * 100)));
    if (percent === lastPercent) return;
    lastPercent = percent;
    gateStatus.textContent = `Загрузка шарика… ${percent}%`;
  }

  startBtn.setAttribute('aria-busy', 'true');
  gateStatus.textContent = 'Загрузка шарика…';

  const mesh = new SplatMesh({
    url: ornamentData.file,
    onProgress: (event) => setProgress(event.loaded, event.total),
  });
  mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  scene.add(mesh);

  try {
    await mesh.initialized;
  } catch (error) {
    console.error(error);
    stage.dataset.state = 'missing';
    gateKicker.textContent = 'Ой';
    gateTitle.textContent = 'Шарик не загрузился';
    gateText.textContent = 'Проверьте соединение и обновите страницу. Если не поможет — откройте ссылку в Safari.';
    gateStatus.textContent = 'Не удалось загрузить файл шарика.';
    startBtn.hidden = true;
    return;
  }

  stage.dataset.ready = 'true';
  startBtn.removeAttribute('aria-busy');
  startBtn.disabled = false;
  startLabel.textContent = 'Открыть шарик';
  gateStatus.textContent = 'Шарик готов';

  function updateCameraDistance() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const targetDiameter = Math.min(width * 0.9, height * 0.56);
    const tanHalfFov = Math.tan((CAMERA_FOV * DEG) / 2);
    cameraDistance = (radius * height) / (Math.max(1, targetDiameter) * tanHalfFov);
    camera.near = Math.max(0.05, cameraDistance * 0.02);
    camera.far = cameraDistance * 4;
    camera.updateProjectionMatrix();
  }

  function onResize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    updateCameraDistance();
    updateCamera();
    applyParallax();
  }

  function updateCamera() {
    const yaw = DEFAULT_YAW_DEG * DEG + controller.yaw;
    const pitch = controller.pitch;
    const cosPitch = Math.cos(pitch);

    camera.position.set(
      target.x + cameraDistance * Math.sin(yaw) * cosPitch,
      target.y + cameraDistance * Math.sin(pitch),
      target.z - cameraDistance * Math.cos(yaw) * cosPitch,
    );
    camera.up.set(0, 1, 0);
    camera.lookAt(target);
  }

  function applyParallax() {
    const yaw = controller.yawDegrees;
    const pitch = controller.pitchDegrees;
    const roll = controller.rollDegrees;

    frameElement.style.transform = [
      `translate3d(${(-yaw * 0.42).toFixed(2)}px, ${(pitch * 0.42).toFixed(2)}px, 0)`,
      `rotateY(${(yaw * 0.26).toFixed(3)}deg)`,
      `rotateX(${(-pitch * 0.26).toFixed(3)}deg)`,
      `rotateZ(${(-roll * 0.35).toFixed(3)}deg)`,
    ].join(' ');

    backdropElement.style.transform = `translate3d(${(-yaw * 0.14).toFixed(2)}px, ${(pitch * 0.14).toFixed(2)}px, 0) scale(1.02)`;
  }

  let started = false;
  let mode = 'idle';

  function updateHint() {
    if (mode === 'gyro') {
      hint.textContent = GYRO_HINT;
    } else if (mode === 'pointer') {
      hint.textContent = POINTER_HINT;
    } else {
      hint.textContent = 'Приготовьтесь…';
    }
  }

  const controller = new OrbitController({
    limitDeg: ORBIT_LIMIT_DEG,
    onModeChange: (nextMode) => {
      const wasStarted = started;
      mode = nextMode;
      updateHint();
      if (wasStarted && nextMode === 'gyro') {
        resetBtn.hidden = false;
        hideToast();
      }
      if (wasStarted && nextMode === 'pointer') {
        resetBtn.hidden = false;
        showToast('Датчики движения недоступны — вращайте шарик пальцем.');
      }
    },
  });

  startBtn.addEventListener('click', async () => {
    if (started) return;
    started = true;
    startBtn.disabled = true;
    startBtn.setAttribute('aria-busy', 'true');
    startLabel.textContent = 'Открываем…';

    try {
      await controller.start(stage);
    } finally {
      startBtn.removeAttribute('aria-busy');
    }

    resetBtn.hidden = false;
    stage.dataset.state = 'open';
    updateHint();
  });

  resetBtn.addEventListener('click', () => {
    controller.reset();
    showToast('Положение шарика сброшено');
  });

  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('orientationchange', onResize, { passive: true });

  onResize();

  let lastTime = performance.now();
  renderer.setAnimationLoop((time) => {
    const delta = (time - lastTime) / 1000;
    lastTime = time;

    controller.update(delta);
    updateCamera();
    applyParallax();
    renderer.render(scene, camera);
  });

  function renderNow() {
    controller.update(1);
    updateCamera();
    applyParallax();
    renderer.render(scene, camera);
  }

  window.__NY27__ = {
    controller,
    camera,
    mesh,
    target,
    get cameraDistance() {
      return cameraDistance;
    },
    setView(yawDeg, pitchDeg) {
      controller.targetYaw = THREE.MathUtils.clamp(yawDeg * DEG, -controller.limit, controller.limit);
      controller.targetPitch = THREE.MathUtils.clamp(pitchDeg * DEG, -controller.limit, controller.limit);
    },
    renderNow,
    reset() {
      controller.reset();
    },
  };
}
