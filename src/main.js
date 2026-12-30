import * as THREE from 'three';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import '@fontsource/literata/400.css';
import '@fontsource/literata/500.css';
import '@fontsource/literata/400-italic.css';
import '@fontsource/golos-text/400.css';
import '@fontsource/golos-text/500.css';
import './style.css';
import { resolveGallery, captionFor } from './ornaments.js';
import { OrbitController } from './orbit.js';
import { mountSnow } from './snow.js';
import { createHdrPacker, createHdrPresenter, parseHdrParams } from './hdr.js';

const DEG = Math.PI / 180;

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
const FRAME_ROTATE_GAIN = 0.3;
const CAPTION_W = WINDOW_W;
const CAPTION_H = FRAME_BOTTOM_MARGIN;
const CAPTION_CENTER_Y = (FRAME_CENTER_Y + FRAME_H / 2 - FRAME_TOP_MARGIN - WINDOW_H + FRAME_CENTER_Y - FRAME_H / 2) / 2;
const SPLAT_RADIUS_UNITS = 1.0047;
const BALL_FILL = 1.05;
const SPLAT_SCALE = (0.0375 * BALL_FILL) / SPLAT_RADIUS_UNITS;

const SLIDE = {
  DURATION_MS: 640,
  DEPTH: 0.058,
  DISTANCE: 0.118,
  SPIN: 0.9,
  CAPTION_SHIFT: 0.022,
  FRAME_SWAY_YAW: 0.028,
  FRAME_SWAY_ROLL: 0.012,
};

const Q_EMPTY = [0.11035249, -0.37994376, 0.04570950, 0.91726536];

const stage = document.getElementById('stage');
const snowCanvas = document.getElementById('snow');
let glCanvas = document.getElementById('gl');

const gate = document.getElementById('gate');
const gateTitle = document.getElementById('gateTitle');
const gateText = document.getElementById('gateText');
const startBtn = document.getElementById('startBtn');
const startLabel = document.getElementById('startLabel');
const gateStatus = document.getElementById('gateStatus');
const resetBtn = document.getElementById('resetBtn');
const prevBtn = document.getElementById('prevBtn');
const nextBtn = document.getElementById('nextBtn');
const toast = document.getElementById('toast');

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

mountSnow(snowCanvas);

const { ornaments, ownerIndex, missingToken } = resolveGallery();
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
  gateTitle.textContent = 'Ссылка не найдена';
  gateText.textContent = message;
  startBtn.hidden = true;
  gateStatus.textContent = status;
  document.title = 'Ссылка не найдена';
  resetBtn.hidden = true;
  prevBtn.hidden = true;
  nextBtn.hidden = true;
}

if (ownerIndex < 0) {
  showMissing(
    'Кажется, ссылка неполная или устарела. Попросите новую — и шарик появится.',
    missingToken ? 'В ссылке нет секретного кода.' : 'Шарик по этой ссылке не найден.',
  );
} else {
  boot().catch((error) => {
    console.error(error);
    showMissing(
      'Не получилось открыть шарик. Обновите страницу или откройте ссылку в Safari.',
      'Ошибка загрузки. Попробуйте ещё раз.',
    );
  });
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function easeInOutCubic(value) {
  const t = clamp01(value);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(value) {
  const t = clamp01(value);
  return 1 - Math.pow(1 - t, 3);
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
  const outerRadius = FRAME_W * 0.07;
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

  const material = new THREE.MeshLambertMaterial({
    color: 0xf4efe4,
    emissive: 0x000000,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'polaroid-frame';
  mesh.userData.material = material;
  return mesh;
}

function wrapCaptionLines(ctx, text, maxWidth) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (!line || ctx.measureText(next).width <= maxWidth) {
      line = next;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function createCaptionTexture(text) {
  const width = 1024;
  const height = Math.round((width * CAPTION_H) / CAPTION_W);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const padX = 48;
  const maxWidth = width - padX * 2;
  const maxLines = 3;
  const content = (text || '').replace(/\s+/g, ' ').trim();

  if (content) {
    let size = 84;
    let lines = [];
    let lineHeight = 0;
    for (; size >= 34; size -= 2) {
      ctx.font = `500 ${size}px Literata, Georgia, serif`;
      lines = wrapCaptionLines(ctx, content, maxWidth);
      lineHeight = Math.round(size * 1.24);
      if (lines.length <= maxLines && lines.length * lineHeight <= height - 18) break;
    }
    if (lines.length > maxLines) {
      lines = lines.slice(0, maxLines);
      let last = lines[maxLines - 1];
      while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
        last = last.slice(0, -1).trimEnd();
      }
      lines[maxLines - 1] = `${last}…`;
    }
    ctx.fillStyle = '#2b241c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const totalHeight = lines.length * lineHeight;
    const firstY = height / 2 - totalHeight / 2 + lineHeight / 2;
    lines.forEach((line, index) => {
      ctx.fillText(line, width / 2, firstY + index * lineHeight);
    });
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createCaptionMesh(text) {
  const geometry = new THREE.PlaneGeometry(CAPTION_W, CAPTION_H);
  const material = new THREE.MeshBasicMaterial({
    map: createCaptionTexture(text),
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'polaroid-caption';
  mesh.position.set(0, CAPTION_CENTER_Y, FRAME_DEPTH / 2 + 0.0002);
  mesh.renderOrder = 1;
  return mesh;
}

function setCaptionTexture(captionMesh, text) {
  const previous = captionMesh.material.map;
  captionMesh.material.map = createCaptionTexture(text);
  captionMesh.material.needsUpdate = true;
  previous?.dispose();
}

async function boot() {
  const ownerItem = ornaments[ownerIndex];
  gateTitle.textContent = ownerItem.title;
  document.title = `${ownerItem.title} — Новый год`;

  const captionTexts = new Set();
  for (const item of ornaments) {
    if (item.placeholder) captionTexts.add(item.placeholder);
    if (item.message) captionTexts.add(item.message);
  }
  if (document.fonts?.load) {
    await Promise.all(
      Array.from(captionTexts, (text) =>
        document.fonts.load('500 84px Literata', text).catch(() => {}),
      ),
    );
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

  scene.add(new THREE.HemisphereLight(0xfaf3e3, 0xa3937c, 2.9));
  const keyLight = new THREE.DirectionalLight(0xfff7ea, 0.9);
  keyLight.position.set(-0.35, 0.6, 1.2);
  scene.add(keyLight);

  const qEmpty = new THREE.Quaternion(Q_EMPTY[0], Q_EMPTY[1], Q_EMPTY[2], Q_EMPTY[3]);
  const qFlipY = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  const qStage = qFlipY.clone().multiply(qEmpty.clone().invert());

  const frame = createPolaroidFrame();
  scene.add(frame);

  const initialText = captionFor(ornaments, ownerIndex, ownerIndex);
  const caption = createCaptionMesh(initialText);
  frame.add(caption);

  const liveViews = new Set();
  const bytesCache = new Map();
  const preparedViews = new Map();
  const viewBuilds = new Map();
  const prepareQueue = [];
  let preparing = false;
  let currentView = null;
  let currentIndex = ownerIndex;
  let switching = false;
  let transition = null;

  function loadBytes(index, onProgress) {
    const item = ornaments[index];
    let entry = bytesCache.get(index);
    if (!entry) {
      entry = { buffer: null, loaded: 0, total: item?.bytes || 0, listeners: new Set(), promise: null };
      entry.promise = (async () => {
        const response = await fetch(item.file);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const headerTotal = Number(response.headers.get('content-length')) || item.bytes || 0;
        if (headerTotal) entry.total = headerTotal;
        if (!response.body?.getReader) {
          const buffer = await response.arrayBuffer();
          entry.buffer = buffer;
          entry.loaded = buffer.byteLength;
          entry.listeners.forEach((fn) => fn(entry.loaded, entry.total || buffer.byteLength));
          return buffer;
        }
        const reader = response.body.getReader();
        const chunks = [];
        let loaded = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          loaded += value.byteLength;
          entry.loaded = loaded;
          entry.listeners.forEach((fn) => fn(loaded, entry.total || loaded));
        }
        const bytes = new Uint8Array(loaded);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.byteLength;
        }
        entry.buffer = bytes.buffer;
        return entry.buffer;
      })();
      entry.promise.catch(() => {
        if (bytesCache.get(index) === entry) bytesCache.delete(index);
      });
      bytesCache.set(index, entry);
    }

    if (!onProgress) return entry.promise;

    const listener = (loaded, total) => onProgress(loaded, total);
    entry.listeners.add(listener);
    if (entry.buffer) onProgress(entry.buffer.byteLength, entry.total || entry.buffer.byteLength);
    else if (entry.loaded) onProgress(entry.loaded, entry.total || entry.loaded);
    const detach = () => entry.listeners.delete(listener);
    entry.promise.then(detach, detach);
    return entry.promise;
  }

  function activateView(view) {
    if (!view || view.inUse || view.disposed) return;
    view.inUse = true;
    scene.add(view.world);
    liveViews.add(view);
  }

  function disposeView(view) {
    if (!view || view.disposed) return;
    view.disposed = true;
    view.inUse = false;
    liveViews.delete(view);
    if (view.world.parent) view.world.parent.remove(view.world);
    view.mesh.dispose?.();
  }

  function createView(index, mesh) {
    const item = ornaments[index];
    const world = new THREE.Group();
    world.name = 'ornamentWorld';
    const pivot = new THREE.Group();
    pivot.name = 'ballPivot';
    const stageRoot = new THREE.Group();
    stageRoot.name = 'stageRoot';
    stageRoot.quaternion.copy(qStage);
    const rotation = (item.model?.rotation || [0, 0, 0]).map((value) => value * DEG);
    mesh.scale.setScalar(SPLAT_SCALE);
    mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
    stageRoot.add(mesh);
    pivot.add(stageRoot);
    world.add(pivot);
    return {
      index,
      item,
      mesh,
      world,
      pivot,
      root: stageRoot,
      inUse: false,
      disposed: false,
    };
  }

  async function buildView(index, { onProgress, onPreparing } = {}) {
    const buffer = await loadBytes(index, onProgress);
    onPreparing?.();
    const mesh = new SplatMesh({ fileBytes: new Uint8Array(buffer), fileType: 'pcsogszip' });
    try {
      await mesh.initialized;
    } catch (error) {
      mesh.dispose?.();
      throw error;
    }
    return createView(index, mesh);
  }

  function ensureView(index) {
    let build = viewBuilds.get(index);
    if (!build) {
      build = buildView(index).finally(() => {
        if (viewBuilds.get(index) === build) viewBuilds.delete(index);
      });
      viewBuilds.set(index, build);
    }
    return build;
  }

  function enqueuePrepare(index) {
    if (index < 0 || index >= ornaments.length) return;
    if (index === currentIndex || preparedViews.has(index) || prepareQueue.includes(index)) return;
    prepareQueue.push(index);
    pumpPrepare();
  }

  async function pumpPrepare() {
    if (preparing) return;
    preparing = true;
    try {
      while (prepareQueue.length) {
        const index = prepareQueue.shift();
        if (index === currentIndex || preparedViews.has(index)) continue;
        try {
          const view = await ensureView(index);
          if (!view.inUse && !view.disposed && !preparedViews.has(index)) {
            preparedViews.set(index, view);
          }
        } catch (error) {
          console.warn('Не удалось заранее загрузить шарик', index, error);
        }
        await new Promise((ready) => window.setTimeout(ready, 80));
      }
    } finally {
      preparing = false;
    }
  }

  function startTransition(targetView, dir, resolve) {
    const oldView = currentView;
    activateView(targetView);
    targetView.world.position.set(dir * SLIDE.DISTANCE, 0, -SLIDE.DEPTH);
    targetView.world.rotation.set(0, dir * SLIDE.SPIN, 0);
    transition = {
      startedAt: performance.now(),
      dir,
      oldView,
      newView: targetView,
      captionSwapped: false,
      oldDisposed: false,
      swayYaw: 0,
      swayRoll: 0,
      resolve,
    };
  }

  function updateTransition(time) {
    if (!transition) return;
    const t = clamp01((time - transition.startedAt) / SLIDE.DURATION_MS);
    const { dir, oldView, newView } = transition;

    if (!transition.oldDisposed) {
      const depthOut = easeInOutCubic(clamp01(t / 0.24));
      const slideOut = easeInOutCubic(clamp01((t - 0.12) / 0.4));
      oldView.world.position.set(-dir * SLIDE.DISTANCE * slideOut, 0, -SLIDE.DEPTH * depthOut);
      oldView.world.rotation.set(0, dir * SLIDE.SPIN * slideOut, 0);
      if (slideOut >= 1 || t >= 0.52) {
        oldView.world.visible = false;
        disposeView(oldView);
        transition.oldDisposed = true;
      }
    }

    const slideIn = easeOutCubic(clamp01((t - 0.42) / 0.58));
    const depthIn = easeInOutCubic(clamp01((t - 0.64) / 0.36));
    newView.world.position.set(dir * SLIDE.DISTANCE * (1 - slideIn), 0, -SLIDE.DEPTH * (1 - depthIn));
    newView.world.rotation.set(0, dir * SLIDE.SPIN * (1 - slideIn), 0);

    if (t >= 0.44 && !transition.captionSwapped) {
      transition.captionSwapped = true;
      setCaptionTexture(caption, captionFor(ornaments, ownerIndex, newView.index));
    }

    if (t < 0.44) {
      const capOut = easeInOutCubic(clamp01((t - 0.04) / 0.28));
      caption.material.opacity = 1 - capOut;
      caption.position.x = -dir * SLIDE.CAPTION_SHIFT * capOut;
    } else {
      const capIn = easeOutCubic(clamp01((t - 0.56) / 0.36));
      caption.material.opacity = capIn;
      caption.position.x = dir * SLIDE.CAPTION_SHIFT * (1 - capIn);
    }

    const bump = Math.sin(Math.PI * t);
    transition.swayYaw = -dir * SLIDE.FRAME_SWAY_YAW * bump;
    transition.swayRoll = dir * SLIDE.FRAME_SWAY_ROLL * bump;

    if (t >= 1) finishTransition();
  }

  function finishTransition() {
    if (!transition) return;
    if (!transition.oldDisposed) {
      transition.oldView.world.visible = false;
      disposeView(transition.oldView);
    }
    transition.newView.world.position.set(0, 0, 0);
    transition.newView.world.rotation.set(0, 0, 0);
    const oldIndex = transition.oldView.index;
    currentView = transition.newView;
    currentIndex = transition.newView.index;
    caption.material.opacity = 1;
    caption.position.x = 0;
    if (!transition.captionSwapped) {
      setCaptionTexture(caption, captionFor(ornaments, ownerIndex, currentIndex));
    }
    document.title = `${ornaments[currentIndex].title} — Новый год`;
    const resolve = transition.resolve;
    transition = null;
    switching = false;
    if (oldIndex !== currentIndex) enqueuePrepare(oldIndex);
    resolve?.(true);
  }

  function swapImmediately(newView, resolve) {
    const oldView = currentView;
    const oldIndex = oldView?.index ?? -1;
    activateView(newView);
    if (oldView && !oldView.disposed) {
      oldView.world.visible = false;
      disposeView(oldView);
    }
    newView.world.position.set(0, 0, 0);
    newView.world.rotation.set(0, 0, 0);
    currentView = newView;
    currentIndex = newView.index;
    setCaptionTexture(caption, captionFor(ornaments, ownerIndex, currentIndex));
    caption.material.opacity = 1;
    caption.position.x = 0;
    document.title = `${ornaments[currentIndex].title} — Новый год`;
    switching = false;
    if (oldIndex >= 0 && oldIndex !== currentIndex) enqueuePrepare(oldIndex);
    resolve?.(true);
  }

  function requestSwitch(step) {
    if (switching || !currentView || stage.dataset.state !== 'open') {
      return Promise.resolve(false);
    }
    if (ornaments.length < 2) return Promise.resolve(false);

    const dir = step > 0 ? 1 : -1;
    const targetIndex = (currentIndex + dir + ornaments.length) % ornaments.length;
    switching = true;

    const pressedBtn = dir > 0 ? nextBtn : prevBtn;
    let loadingShown = false;
    const loadingTimer = window.setTimeout(() => {
      loadingShown = true;
      pressedBtn.setAttribute('aria-busy', 'true');
      pressedBtn.dataset.loading = 'true';
    }, 140);
    const clearLoading = () => {
      window.clearTimeout(loadingTimer);
      if (loadingShown) {
        pressedBtn.removeAttribute('aria-busy');
        delete pressedBtn.dataset.loading;
      }
    };

    const prepared = preparedViews.get(targetIndex) ?? null;
    if (prepared) preparedViews.delete(targetIndex);
    const ready = prepared && !prepared.disposed ? Promise.resolve(prepared) : ensureView(targetIndex).then((view) => {
      preparedViews.delete(targetIndex);
      return view;
    });

    return new Promise((resolve) => {
      ready
        .then((targetView) => {
          clearLoading();
          if (targetView.disposed) {
            switching = false;
            showToast('Не получилось загрузить шарик. Попробуйте ещё раз.');
            resolve(false);
            return;
          }
          if (reducedMotion.matches) {
            swapImmediately(targetView, resolve);
          } else {
            startTransition(targetView, dir, resolve);
          }
        })
        .catch((error) => {
          console.error(error);
          clearLoading();
          switching = false;
          showToast('Не получилось загрузить шарик. Попробуйте ещё раз.');
          resolve(false);
        });
    });
  }

  const progressTotal = ownerItem.bytes || 0;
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

  try {
    currentView = await buildView(ownerIndex, {
      onProgress: (loaded, total) => setProgress(loaded, total),
      onPreparing: () => {
        lastPercent = -1;
        gateStatus.textContent = 'Подготовка шарика…';
      },
    });
  } catch (error) {
    console.error(error);
    stage.dataset.state = 'missing';
    gateTitle.textContent = 'Шарик не загрузился';
    gateText.textContent = 'Проверьте соединение и обновите страницу. Если не поможет — откройте ссылку в Safari.';
    gateStatus.textContent = 'Не удалось загрузить файл шарика.';
    startBtn.hidden = true;
    prevBtn.hidden = true;
    nextBtn.hidden = true;
    return;
  }

  currentIndex = ownerIndex;
  activateView(currentView);
  stage.dataset.ready = 'true';
  startBtn.removeAttribute('aria-busy');
  startBtn.disabled = false;
  startLabel.textContent = 'Открыть шарик';
  gateStatus.textContent = 'Шарик готов';

  for (let i = 0; i < ornaments.length; i++) {
    if (i === ownerIndex) continue;
    enqueuePrepare(i);
  }

  let screenRect = computeScreenRect(window.innerWidth, window.innerHeight);

  function applyPolaroidLayout() {
    const width = window.innerWidth;
    const height = window.innerHeight;

    const frameW = FRAME_W / screenRect.w * width;
    const frameH = FRAME_H / screenRect.h * height;
    const frameLeft = width / 2 - FRAME_W / 2 / screenRect.w * width;
    const frameTop = height / 2 - (FRAME_CENTER_Y + FRAME_H / 2) / screenRect.h * height;
    const windowBottomPx = height / 2 - (WINDOW_CENTER_Y - WINDOW_H / 2) / screenRect.h * height;
    const navTop = height / 2 - CAPTION_CENTER_Y / screenRect.h * height;

    stage.style.setProperty('--frame-left', `${frameLeft}px`);
    stage.style.setProperty('--frame-top', `${frameTop}px`);
    stage.style.setProperty('--frame-w', `${frameW}px`);
    stage.style.setProperty('--frame-h', `${frameH}px`);
    stage.style.setProperty('--nav-top', `${navTop}px`);
    stage.style.setProperty('--toast-bottom', `${Math.max(10, height - windowBottomPx + 14)}px`);

    const pad = 0;
    const frameRadius = Math.max(0, (FRAME_W * 0.07) / screenRect.w * width + pad);
    const clip = [
      `inset(${Math.max(0, frameTop - pad)}px`,
      `${Math.max(0, width - (frameLeft + frameW) - pad)}px`,
      `${Math.max(0, height - (frameTop + frameH) - pad)}px`,
      `${Math.max(0, frameLeft - pad)}px`,
      `round ${frameRadius}px)`,
    ].join(' ');
    glCanvas.style.clipPath = clip;
    glCanvas.style.webkitClipPath = clip;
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

  let controller;
  function updateCamera() {
    const { x, y, z } = controller.eye;
    applyOffAxisCamera(camera, screenRect.w, screenRect.h, x, y, z);
    const { yaw, pitch } = controller.rotate;
    for (const view of liveViews) {
      view.pivot.rotation.set(pitch, yaw, 0);
    }
    frame.rotation.set(pitch * FRAME_ROTATE_GAIN, yaw * FRAME_ROTATE_GAIN + (transition?.swayYaw ?? 0), transition?.swayRoll ?? 0);
  }

  let started = false;
  let mode = 'idle';

  controller = new OrbitController({
    onModeChange: (nextMode) => {
      const wasStarted = started;
      mode = nextMode;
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

  function showNavButtons() {
    if (ornaments.length > 1) {
      prevBtn.hidden = false;
      nextBtn.hidden = false;
    }
  }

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
    showNavButtons();
    stage.dataset.state = 'open';
  });

  prevBtn.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });
  nextBtn.addEventListener('pointerdown', (event) => {
    event.stopPropagation();
  });
  prevBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    requestSwitch(-1);
  });
  nextBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    requestSwitch(1);
  });

  resetBtn.addEventListener('click', () => {
    controller.reset();
    showToast('Положение шарика сброшено');
  });

  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    if (stage.dataset.state !== 'open') return;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      requestSwitch(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      requestSwitch(1);
    }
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
    updateTransition(time);
    updateCamera();
    drawFrame();
  });

  function renderNow() {
    controller.snap();
    updateCamera();
    drawFrame();
  }

  function goTo(index) {
    if (index < 0 || index >= ornaments.length) return Promise.resolve(false);
    if (currentIndex === index) return Promise.resolve(true);
    const forward = (index - currentIndex + ornaments.length) % ornaments.length;
    const step = forward > ornaments.length / 2 ? -1 : 1;
    return requestSwitch(step).then((ok) => (ok ? goTo(index) : false));
  }

  window.__NY27__ = {
    controller,
    camera,
    spark,
    frame,
    caption,
    get mesh() {
      return currentView?.mesh ?? null;
    },
    get stageRoot() {
      return currentView?.root ?? null;
    },
    get ballPivot() {
      return currentView?.pivot ?? null;
    },
    get target() {
      return new THREE.Vector3(0, 0, 0);
    },
    gallery: {
      get ornaments() {
        return ornaments;
      },
      get currentIndex() {
        return currentIndex;
      },
      get ownerIndex() {
        return ownerIndex;
      },
      get switching() {
        return switching;
      },
      get transitioning() {
        return Boolean(transition);
      },
      get captionText() {
        return captionFor(ornaments, ownerIndex, currentIndex);
      },
      get layers() {
        return Array.from(liveViews, (view) => ({ index: view.index, disposed: view.disposed }));
      },
      get prepared() {
        return Array.from(preparedViews.keys());
      },
      next: () => requestSwitch(1),
      prev: () => requestSwitch(-1),
      goTo,
    },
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
