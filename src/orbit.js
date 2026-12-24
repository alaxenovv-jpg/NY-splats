const DEG = Math.PI / 180;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const wrapDegrees = (value) => {
  let result = value;
  while (result > 180) result -= 360;
  while (result < -180) result += 360;
  return result;
};

export class OrbitController {
  constructor({ limitDeg = 35, onModeChange = () => {} } = {}) {
    this.limit = limitDeg * DEG;
    this.onModeChange = onModeChange;
    this.mode = 'idle';
    this.base = null;
    this.lastSample = null;
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.targetRoll = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;
    this._drag = null;
    this._sensorTimeout = 0;
    this._element = null;

    this._handleOrientation = this._handleOrientation.bind(this);
    this._handlePointerDown = this._handlePointerDown.bind(this);
    this._handlePointerMove = this._handlePointerMove.bind(this);
    this._handlePointerUp = this._handlePointerUp.bind(this);
  }

  async start(element) {
    this._element = element;
    element.addEventListener('pointerdown', this._handlePointerDown);

    this._setMode('pending');
    const granted = await this._requestPermission();

    if (!granted) {
      this._setMode('pointer');
      return;
    }

    window.addEventListener('deviceorientation', this._handleOrientation, { passive: true });
    this._sensorTimeout = window.setTimeout(() => {
      if (this.mode === 'pending') {
        this._setMode('pointer');
      }
    }, 1100);
  }

  async _requestPermission() {
    if (typeof window.DeviceOrientationEvent === 'undefined') return false;

    const Constructor = window.DeviceOrientationEvent;
    if (typeof Constructor.requestPermission === 'function') {
      try {
        const result = await Constructor.requestPermission();
        return result === 'granted';
      } catch {
        return false;
      }
    }

    return true;
  }

  _handleOrientation(event) {
    if (event.beta == null || event.gamma == null) return;

    const sample = {
      alpha: event.alpha ?? 0,
      beta: event.beta,
      gamma: event.gamma,
    };

    if (!this.base) {
      this.base = sample;
      this.lastSample = sample;
      window.clearTimeout(this._sensorTimeout);
      this._setMode('gyro');
      return;
    }

    this.lastSample = sample;

    const deltaGamma = sample.gamma - this.base.gamma;
    const deltaBeta = sample.beta - this.base.beta;
    const deltaAlpha = wrapDegrees(sample.alpha - this.base.alpha);

    this.targetYaw = clamp(deltaGamma * DEG, -this.limit, this.limit);
    this.targetPitch = clamp(-deltaBeta * DEG, -this.limit, this.limit);
    this.targetRoll = clamp(deltaAlpha * DEG * 0.22, -7 * DEG, 7 * DEG);
  }

  _setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.onModeChange(mode);
  }

  _handlePointerDown(event) {
    if (this.mode === 'gyro' || !event.isPrimary) return;

    this._drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      yaw: this.targetYaw,
      pitch: this.targetPitch,
    };

    try {
      this._element.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic or already released pointer: drag still works without capture.
    }
    this._element.addEventListener('pointermove', this._handlePointerMove);
    this._element.addEventListener('pointerup', this._handlePointerUp);
    this._element.addEventListener('pointercancel', this._handlePointerUp);
  }

  _handlePointerMove(event) {
    if (!this._drag || event.pointerId !== this._drag.pointerId) return;

    const dx = event.clientX - this._drag.x;
    const dy = event.clientY - this._drag.y;
    const scale = 0.0034;

    this.targetYaw = clamp(this._drag.yaw + dx * scale, -this.limit, this.limit);
    this.targetPitch = clamp(this._drag.pitch - dy * scale, -this.limit, this.limit);
  }

  _handlePointerUp(event) {
    if (!this._drag || event.pointerId !== this._drag.pointerId) return;

    try {
      this._element.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore capture release failures for synthetic pointers.
    }
    this._element.removeEventListener('pointermove', this._handlePointerMove);
    this._element.removeEventListener('pointerup', this._handlePointerUp);
    this._element.removeEventListener('pointercancel', this._handlePointerUp);
    this._drag = null;
  }

  reset() {
    if (this.mode === 'gyro' && this.lastSample) {
      this.base = { ...this.lastSample };
    }
    this.targetYaw = 0;
    this.targetPitch = 0;
    this.targetRoll = 0;
  }

  update(deltaSeconds) {
    const dt = Math.min(deltaSeconds, 0.05);
    const smoothing = 1 - Math.exp(-dt * 10);

    this.yaw += (this.targetYaw - this.yaw) * smoothing;
    this.pitch += (this.targetPitch - this.pitch) * smoothing;
    this.roll += (this.targetRoll - this.roll) * smoothing;
  }

  get yawDegrees() {
    return this.yaw / DEG;
  }

  get pitchDegrees() {
    return this.pitch / DEG;
  }

  get rollDegrees() {
    return this.roll / DEG;
  }

  getState() {
    return {
      mode: this.mode,
      yaw: this.yawDegrees,
      pitch: this.pitchDegrees,
      roll: this.rollDegrees,
    };
  }
}
