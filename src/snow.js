export function mountSnow(canvas) {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return { destroy() {} };

  let width = 0;
  let height = 0;
  let dpr = 1;
  let flakes = [];
  let rafId = 0;
  let lastTime = 0;
  let running = false;

  const createFlake = (randomY = true) => {
    const depth = Math.random();
    return {
      x: Math.random() * width,
      y: randomY ? Math.random() * height : -12,
      radius: 0.5 + depth * 1.3,
      speed: 6 + depth * 16,
      drift: (Math.random() - 0.5) * (4 + depth * 8),
      sway: 0.4 + Math.random() * 1.2,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.12 + depth * 0.34,
    };
  };

  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const count = Math.min(34, Math.max(16, Math.round(width / 11)));
    flakes = Array.from({ length: count }, () => createFlake(true));
  };

  const draw = (time) => {
    if (!running) return;
    rafId = window.requestAnimationFrame(draw);

    const delta = Math.min((time - lastTime) / 1000 || 0, 0.05);
    lastTime = time;
    ctx.clearRect(0, 0, width, height);

    for (const flake of flakes) {
      flake.y += flake.speed * delta;
      flake.x += (flake.drift + Math.sin(flake.phase + time * 0.001 * flake.sway) * 5) * delta;

      if (flake.y > height + 14) {
        Object.assign(flake, createFlake(false));
        flake.x = Math.random() * width;
      }
      if (flake.x < -16) flake.x = width + 12;
      if (flake.x > width + 16) flake.x = -12;

      ctx.beginPath();
      ctx.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 252, 243, ${flake.alpha})`;
      ctx.fill();
    }
  };

  const start = () => {
    if (running || reducedMotion.matches) return;
    running = true;
    lastTime = performance.now();
    rafId = window.requestAnimationFrame(draw);
  };

  const stop = () => {
    running = false;
    window.cancelAnimationFrame(rafId);
  };

  const onVisibility = () => {
    if (document.hidden) stop();
    else start();
  };

  const onReducedMotionChange = () => {
    if (reducedMotion.matches) {
      stop();
      ctx.clearRect(0, 0, width, height);
    } else {
      start();
    }
  };

  resize();
  start();
  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  reducedMotion.addEventListener?.('change', onReducedMotionChange);

  return {
    destroy() {
      stop();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      reducedMotion.removeEventListener?.('change', onReducedMotionChange);
    },
  };
}
