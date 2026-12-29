import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import './style.css';
import { resolveOrnament } from './ornaments.js';
import { OrbitController } from './orbit.js';
import { mountSnow } from './snow.js';
import { createHdrPacker, createHdrPresenter, parseHdrParams } from './hdr.js';

const DEG = Math.PI / 180;
const GYRO_HINT = 'Держите телефон на расстоянии вытянутой руки и слегка наклоняйте его.';
const POINTER_HINT = 'Вращайте шарик пальцем или мышью.';

const FRAME_W = 0.0912;
const FRAME_H = 0.14854;
const WINDOW_W = 0.0816;
const WINDOW_H = 0.10843;
const FRAME_TOP_MARGIN = 0.00537;
const FRAME_BOTTOM_MARGIN = 0.03474;
const FRAME_DEPTH = 0.00143;
const FRAME_CENTER_Y = -0.00638;
const WINDOW_CENTER_Y = FRAME_CENTER_Y + (FRAME_BOTTOM_MARGIN - FRAME_TOP_MARGIN) / 2;
const BASE_MARGIN = 1.08;
const NEAR = 0.02;
const FAR = 5.0;
const SPLAT_RADIUS_UNITS = 1.0047;
const BALL_FILL = 1.05;
const SPLAT_SCALE = (0.0375 * BALL_FILL) / SPLAT_RADIUS_UNITS;

const Q_EMPTY = [0.11035249, -0.37994376, 0.04570950, 0.91726536];

const stage = document.getElementById('stage');
const snowCanvas = document.getElementById('snow');
let glCanvas = document.getElementById('gl');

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

function computeScreenRect(viewportWidth, viewportHeight) {
  const vpAspect = viewportWidth / Math.max(1, viewportHeight);
  const frameAspect = FRAME_W / FRAME_H;
  if (vpAspect < frameAspect) {
    const w = FRAME_W * BASE_MARGIN;
    return { w, h: w / vpAspect };
  }
  const h = FRAME_H * BASE_MARGIN;
  return { w: h * vpAspect, h };
}

function applyOffAxisCamera(camera, screenW, screenH, ex, ey, ez) {
  const safeEz = Math.max(0.2, ez);
  const k = NEAR / safeEz;
  const left = (-screenW * 0.5 - ex) * k;
  const right = (screenW * 0.5 - ex) * k;
  const bottom = (-screenH * 0.5 - ey) * k;
  const top = (screenH * 0.5 - ey) * k;

  camera.position.set(ex, ey, safeEz);
  camera.quaternion.identity();
  camera.projectionMatrix.makePerspective(left, right, top, bottom, NEAR, FAR);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

function addRoundedRect(path, left, bottom, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  const right = left + width;
  const top = bottom + height;
  path.moveTo(left + r, bottom);
  path.lineTo(right - r, bottom);
  path.absarc(right - r, bottom + r, r, -Math.PI / 2, 0, false);
  path.lineTo(right, top - r);
  path.absarc(right - r, top - r, r, 0, Math.PI / 2, false);
  path.lineTo(left + r, top);
  path.absarc(left + r, top - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(left, bottom + r);
  path.absarc(left + r, bottom + r, r, Math.PI, Math.PI * 1.5, false);
  path.closePath();
  return path;
}

function createPolaroidFrame() {
  const outerRadius = FRAME_W * 0.2;
  const innerRadius = Math.max(0.002, outerRadius - (FRAME_W - WINDOW_W) / 2);

  const outer = new THREE.Shape();
  const left = -FRAME_W / 2;
  const bottom = FRAME_CENTER_Y - FRAME_H / 2;
  addRoundedRect(outer, left, bottom, FRAME_W, FRAME_H, outerRadius);

  const holeLeft = -WINDOW_W / 2;
  const holeBottom = FRAME_CENTER_Y + FRAME_H / 2 - FRAME_TOP_MARGIN - WINDOW_H;
  const hole = new THREE.Path();
  addRoundedRect(hole, holeLeft, holeBottom, WINDOW_W, WINDOW_H, innerRadius);
  outer.holes.push(hole);

  const geometry = new THREE.ExtrudeGeometry(outer, {
    depth: FRAME_DEPTH,
    bevelEnabled: false,
    steps: 1,
    curveSegments: 12,
  });
  geometry.translate(0, 0, -FRAME_DEPTH / 2);

  const material = new THREE.MeshStandardMaterial({
    color: 0xeee5d3,
    roughness: 0.85,
    metalness: 0,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'polaroid-frame';
  return mesh;
}

async function boot(ornamentData) {
  ornamentTitle.textContent = ornamentData.title;
  gateTitle.textContent = ornamentData.title;
  document.title = `${ornamentData.title} — Новый год`;

  if (ornamentData.author) {
    gateKicker.textContent = `Шарик от ${ornamentData.author}`;
  }

  const hdrParams = parseHdrParams();
  const rootStyles = getComputedStyle(document.documentElement);
  const readCssNumber = (name, fallback) => {
    const value = Number.parseFloat(rootStyles.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
  };
  const glContrast = readCssNumber('--gl-contrast', 1.15);
  const glSaturate = readCssNumber('--gl-saturate', 1.04);

  let hdrPresenter = await createHdrPresenter(glCanvas, {
    force: hdrParams.force,
    exposure: hdrParams.exposure,
    contrast: glContrast,
    saturate: glSaturate,
    highlightBoost: hdrParams.highlightBoost,
  });

  if (!hdrPresenter.ok && hdrPresenter.canvasTainted) {
    const freshCanvas = glCanvas.cloneNode(false);
    glCanvas.replaceWith(freshCanvas);
    glCanvas = freshCanvas;
  }

  let hdrActive = hdrPresenter.ok;
  let glSourceCanvas = hdrActive ? document.createElement('canvas') : glCanvas;
  let hdrPacker = null;

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      canvas: glSourceCanvas,
      antialias: false,
      alpha: !hdrActive,
      powerPreference: 'high-performance',
    });
  } catch (error) {
    if (hdrActive) {
      console.warn('HDR offscreen WebGL init failed, falling back to SDR:', error);
      hdrPresenter.dispose();
      hdrPresenter = { ok: false, reason: 'offscreen-webgl-error', displaySupportsHdr: hdrPresenter.displaySupportsHdr };
      hdrActive = false;
      const freshCanvas = glCanvas.cloneNode(false);
      glCanvas.replaceWith(freshCanvas);
      glCanvas = freshCanvas;
      glSourceCanvas = glCanvas;
      try {
        renderer = new THREE.WebGLRenderer({
          canvas: glSourceCanvas,
          antialias: false,
          alpha: true,
          powerPreference: 'high-performance',
        });
      } catch (fallbackError) {
        console.error(fallbackError);
        showMissing(
          'Вашему браузеру не удалось показать трёхмерный шарик. Откройте ссылку в Safari на iPhone.',
          'WebGL недоступен.',
        );
        return;
      }
    } else {
      console.error(error);
      showMissing(
        'Вашему браузеру не удалось показать трёхмерный шарик. Откройте ссылку в Safari на iPhone.',
        'WebGL недоступен.',
      );
      return;
    }
  }

  if (hdrActive) {
    hdrPacker = createHdrPacker(renderer);
    if (!hdrPacker) {
      hdrPresenter.dispose();
      renderer.dispose();
      hdrPresenter = { ok: false, reason: 'no-half-float-rt', displaySupportsHdr: hdrPresenter.displaySupportsHdr };
      hdrActive = false;
      const freshCanvas = glCanvas.cloneNode(false);
      glCanvas.replaceWith(freshCanvas);
      glCanvas = freshCanvas;
      glSourceCanvas = glCanvas;
      renderer = new THREE.WebGLRenderer({
        canvas: glSourceCanvas,
        antialias: false,
        alpha: true,
        powerPreference: 'high-performance',
      });
    }
  }

  stage.dataset.hdr = hdrActive ? 'true' : 'false';
  const getPixelSize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    return {
      dpr,
      width: Math.max(1, Math.round(window.innerWidth * dpr)),
      height: Math.max(1, Math.round(window.innerHeight * dpr)),
    };
  };

  if (hdrActive) {
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    const { width, height } = getPixelSize();
    const okPack = hdrPacker.resize(width, height);
    const okPresent = hdrPresenter.resize(width, height);
    if (okPack && okPresent) {
      renderer.setSize(width, height * 2, false);
    } else {
      hdrPacker.dispose();
      hdrPresenter.dispose();
      renderer.dispose();
      hdrPacker = null;
      hdrPresenter = { ok: false, reason: 'texture-size-exceeded', displaySupportsHdr: hdrPresenter.displaySupportsHdr };
      hdrActive = false;
      stage.dataset.hdr = 'false';
      const freshCanvas = glCanvas.cloneNode(false);
      glCanvas.replaceWith(freshCanvas);
      glCanvas = freshCanvas;
      glSourceCanvas = glCanvas;
      renderer = new THREE.WebGLRenderer({
        canvas: glSourceCanvas,
        antialias: false,
        alpha: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setSize(window.innerWidth, window.innerHeight, false);
    }
  } else {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, NEAR, FAR);
  const spark = new SparkRenderer({ renderer, accumExtSplats: hdrActive, clipXY: 1.8 });
  scene.add(spark);

  scene.add(new THREE.HemisphereLight(0xfff8ec, 0x2a3646, 2.4));
  const keyLight = new THREE.DirectionalLight(0xfff1d6, 2.6);
  keyLight.position.set(-0.35, 0.6, 1.2);
  scene.add(keyLight);

  const model = ornamentData.model ?? { rotation: [0, 0, 0] };
  const rotation = (model.rotation || [0, 0, 0]).map((value) => value * DEG);

  const qEmpty = new THREE.Quaternion(Q_EMPTY[0], Q_EMPTY[1], Q_EMPTY[2], Q_EMPTY[3]);
  const qFlipY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const qStage = qFlipY.clone().multiply(qEmpty.clone().invert());

  const stageRoot = new THREE.Group();
  stageRoot.name = 'stageRoot';
  stageRoot.quaternion.copy(qStage);
  scene.add(stageRoot);

  const ballPivot = new THREE.Group();
  ballPivot.name = 'ballPivot';
  stageRoot.add(ballPivot);

  const frame = createPolaroidFrame();
  scene.add(frame);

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
  mesh.scale.setScalar(SPLAT_SCALE);
  mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
  ballPivot.add(mesh);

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

  let screenRect = computeScreenRect(window.innerWidth, window.innerHeight);

  function applyPolaroidLayout() {
    const width = window.innerWidth;
    const height = window.innerHeight;

    const frameW = FRAME_W / screenRect.w * width;
    const frameH = FRAME_H / screenRect.h * height;
    const frameLeft = width / 2 - FRAME_W / 2 / screenRect.w * width;
    const frameTop = height / 2 - (FRAME_CENTER_Y + FRAME_H / 2) / screenRect.h * height;
    const captionH = FRAME_BOTTOM_MARGIN / screenRect.h * height;
    const windowBottomPx = height / 2 - (WINDOW_CENTER_Y - WINDOW_H / 2) / screenRect.h * height;

    stage.style.setProperty('--frame-left', `${frameLeft}px`);
    stage.style.setProperty('--frame-top', `${frameTop}px`);
    stage.style.setProperty('--frame-w', `${frameW}px`);
    stage.style.setProperty('--frame-h', `${frameH}px`);
    stage.style.setProperty('--caption-h', `${captionH}px`);
    stage.style.setProperty('--toast-bottom', `${Math.max(10, height - windowBottomPx + 14)}px`);
  }

  function onResize() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    if (hdrActive && hdrPacker && hdrPresenter.ok) {
      const px = getPixelSize();
      const okPack = hdrPacker.resize(px.width, px.height);
      const okPresent = hdrPresenter.resize(px.width, px.height);
      if (okPack && okPresent) {
        renderer.setSize(px.width, px.height * 2, false);
      }
    } else {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height, false);
    }
    screenRect = computeScreenRect(width, height);
    applyPolaroidLayout();
    updateCamera();
  }

  function updateCamera() {
    const { x, y, z } = controller.eye;
    applyOffAxisCamera(camera, screenRect.w, screenRect.h, x, y, z);
    const { yaw, pitch } = controller.rotate;
    ballPivot.rotation.set(pitch, yaw, 0);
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

  function drawFrame() {
    if (hdrActive && hdrPacker && hdrPresenter.ok) {
      hdrPacker.renderAndPack(scene, camera);
      hdrPresenter.present(glSourceCanvas);
    } else {
      renderer.render(scene, camera);
    }
  }

  let lastTime = performance.now();
  renderer.setAnimationLoop((time) => {
    const delta = (time - lastTime) / 1000;
    lastTime = time;

    controller.update(delta);
    updateCamera();
    drawFrame();
  });

  function renderNow() {
    controller.snap();
    updateCamera();
    drawFrame();
  }

  window.__NY27__ = {
    controller,
    camera,
    mesh,
    spark,
    stageRoot,
    ballPivot,
    frame,
    target: new THREE.Vector3(0, 0, 0),
    hdr: {
      get active() {
        return hdrActive;
      },
      reason: hdrPresenter.reason,
      displaySupportsHdr: hdrPresenter.displaySupportsHdr,
      getTuning: () => (hdrPresenter.ok ? hdrPresenter.getTuning() : null),
      setTuning: (values) => (hdrPresenter.ok ? hdrPresenter.setTuning(values) : undefined),
      readStats: () => (hdrPacker ? hdrPacker.readStats() : null),
    },
    get screenRect() {
      return { ...screenRect };
    },
    setView(yawDeg, pitchDeg) {
      controller.setAngles(yawDeg * DEG, pitchDeg * DEG);
      controller.snap();
      updateCamera();
      drawFrame();
    },
    renderNow,
    reset() {
      controller.reset();
    },
  };
}
