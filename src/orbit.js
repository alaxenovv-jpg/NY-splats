import * as THREE from 'three';

const DEG = Math.PI / 180;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const MOTION = {
  VIEW_DISTANCE: 0.84853,
  MAX_ANGLE_DEG: 35,
  INVERT_YAW: false,
  INVERT_PITCH: true,
  USE_QUAT_GYRO: false,
  ROTATE_GAIN: 0.7,
  ROTATE_STIFFNESS: 22,
  ROTATE_DAMPING: 0.6,
};

const _euler = new THREE.Euler();
const _qScreen = new THREE.Quaternion();
const _qCameraFix = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const _zee = new THREE.Vector3(0, 0, 1);

function screenOrientationRad() {
  const angle =
    (typeof window !== 'undefined' && window.screen?.orientation?.angle) ??
    (typeof window !== 'undefined' ? window.orientation : 0) ??
    0;
  return angle * DEG;
}

function deviceQuaternion(alphaDeg, betaDeg, gammaDeg, out, orientRad) {
  _euler.set(betaDeg * DEG, alphaDeg * DEG, -gammaDeg * DEG, 'YXZ');
  out.setFromEuler(_euler);
  out.multiply(_qCameraFix);
  _qScreen.setFromAxisAngle(_zee, -orientRad);
  out.multiply(_qScreen);
  return out;
}

export class OrbitController {
  constructor({ limitDeg = MOTION.MAX_ANGLE_DEG, onModeChange = () => {} } = {}) {
    this.limit = limitDeg * DEG;
    this.viewDistance = MOTION.VIEW_DISTANCE;
    this.invertYaw = MOTION.INVERT_YAW;
    this.invertPitch = MOTION.INVERT_PITCH;
    this.useQuatGyro = MOTION.USE_QUAT_GYRO;
    this.rotateGain = MOTION.ROTATE_GAIN;
    this.rotateStiffness = MOTION.ROTATE_STIFFNESS;
    this.rotateDamping = MOTION.ROTATE_DAMPING;
    this.onModeChange = onModeChange;

    this.mode = 'idle';
    this.targetYaw = 0;
    this.targetPitch = 0;

    this.eye = new THREE.Vector3(0, 0, this.viewDistance);

    this._yawTarget = 0;
    this._pitchTarget = 0;
    this._yaw = 0;
    this._pitch = 0;

    this._rotYaw = 0;
    this._rotPitch = 0;
    this._rotYawVel = 0;
    this._rotPitchVel = 0;
    this.rotate = { yaw: 0, pitch: 0 };

    this._qBase = null;
    this._qCurr = new THREE.Quaternion();
    this._eyeDirRoom = new THREE.Vector3(0, 0, 1);
    this._baseSample = null;
    this._lastSample = null;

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

  setAngles(yawRad, pitchRad) {
    this.targetYaw = clamp(yawRad, -this.limit, this.limit);
    this.targetPitch = clamp(pitchRad, -this.limit, this.limit);
    this._yawTarget = this.targetYaw;
    this._pitchTarget = this.targetPitch;
  }

  _handleOrientation(event) {
    if (event.beta == null || event.gamma == null) return;

    const sample = {
      alpha: event.alpha ?? 0,
      beta: event.beta,
      gamma: event.gamma,
    };

    if (this.useQuatGyro && event.alpha != null) {
      const orientRad = screenOrientationRad();
      deviceQuaternion(event.alpha, event.beta, event.gamma, this._qCurr, orientRad);

      if (!this._qBase) {
        this._qBase = this._qCurr.clone();
        this._eyeDirRoom.set(0, 0, 1).applyQuaternion(this._qBase);
        this._lastSample = { ...sample };
        window.clearTimeout(this._sensorTimeout);
        this._setMode('gyro');
        return;
      }

      this._lastSample = { ...sample };

      const local = this._eyeDirRoom
        .clone()
        .applyQuaternion(this._qCurr.clone().invert());

      if (this.invertYaw) local.x = -local.x;
      if (this.invertPitch) local.y = -local.y;

      const len = local.length();
      if (len < 1e-6) return;
      local.divideScalar(len);

      this.setAngles(Math.atan2(-local.x, local.z), Math.asin(clamp(local.y, -1, 1)));
      return;
    }

    if (!this._baseSample) {
      this._baseSample = { ...sample };
      this._lastSample = { ...sample };
      window.clearTimeout(this._sensorTimeout);
      this._setMode('gyro');
      return;
    }

    this._lastSample = { ...sample };

    let yaw = (sample.gamma - this._baseSample.gamma) * DEG;
    let pitch = (sample.beta - this._baseSample.beta) * DEG;
    if (this.invertYaw) yaw = -yaw;
    if (this.invertPitch) pitch = -pitch;

    this.setAngles(yaw, pitch);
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

    this.setAngles(this._drag.yaw + dx * scale, this._drag.pitch + dy * scale);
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
    if (this.mode === 'gyro') {
      if (this._qBase) {
        this._qBase = this._qCurr.clone();
        this._eyeDirRoom.set(0, 0, 1).applyQuaternion(this._qBase);
      }
      if (this._lastSample) {
        this._baseSample = { ...this._lastSample };
      }
    }
    this.targetYaw = 0;
    this.targetPitch = 0;
    this._yawTarget = 0;
    this._pitchTarget = 0;
  }

  snap() {
    this._yaw = this._yawTarget;
    this._pitch = this._pitchTarget;
    this._rotYaw = this._yaw;
    this._rotPitch = this._pitch;
    this._rotYawVel = 0;
    this._rotPitchVel = 0;
    this._applyState();
  }

  update(deltaSeconds) {
    const dt = Math.min(Math.max(deltaSeconds, 0), 0.05);
    if (dt <= 0) return;

    const smoothing = 1 - Math.exp(-dt * 8);
    this._yaw += (this._yawTarget - this._yaw) * smoothing;
    this._pitch += (this._pitchTarget - this._pitch) * smoothing;

    const k = this.rotateStiffness;
    const c = 2 * this.rotateDamping * Math.sqrt(k);
    this._rotYawVel += (k * (this._yaw - this._rotYaw) - c * this._rotYawVel) * dt;
    this._rotPitchVel += (k * (this._pitch - this._rotPitch) - c * this._rotPitchVel) * dt;
    this._rotYaw = clamp(this._rotYaw + this._rotYawVel * dt, -this.limit, this.limit);
    this._rotPitch = clamp(this._rotPitch + this._rotPitchVel * dt, -this.limit, this.limit);

    this._applyState();
  }

  _applyState() {
    this.eye.set(0, 0, this.viewDistance);
    this.rotate.yaw = this._rotYaw * this.rotateGain;
    this.rotate.pitch = this._rotPitch * this.rotateGain;
  }

  get yawDegrees() {
    return this._yaw / DEG;
  }

  get pitchDegrees() {
    return this._pitch / DEG;
  }

  getState() {
    return {
      mode: this.mode,
      yaw: this.yawDegrees,
      pitch: this.pitchDegrees,
      eye: { x: this.eye.x, y: this.eye.y, z: this.eye.z },
      rotate: { ...this.rotate },
    };
  }
}
