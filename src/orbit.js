import * as THREE from 'three';

const DEG = Math.PI / 180;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const PARALLAX = {
  VIEW_DISTANCE: 0.84853,
  MAX_ANGLE_DEG: 35,
  PARALLAX_GAIN: 0.5,
  INVERT_YAW: false,
  INVERT_PITCH: true,
  USE_QUAT_GYRO: false,
  EXTRA_ROTATE_DEG: 22,
  HORIZONTAL_SQUASH: 0.45,
  ROTATE_STIFFNESS: 22,
  ROTATE_DAMPING: 0.6,
};

const _euler = new THREE.Euler();
const _qScreen = new THREE.Quaternion();
const _qCameraFix = new THREE.Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const _zee = new THREE.Vector3(0, 0, 1);
const _identity = new THREE.Quaternion();
const _qFull = new THREE.Quaternion();
const _qClamped = new THREE.Quaternion();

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

function limitTowardEye(dir, maxAngleRad, gain, out) {
  const angle = Math.acos(clamp(dir.z, -1, 1));
  if (angle < 1e-6) {
    out.set(0, 0, 1);
    return out;
  }
  const capped = Math.min(angle, maxAngleRad) * gain;
  const factor = clamp(capped / angle, 0, 1);
  _qFull.setFromUnitVectors(_zee, dir);
  _qClamped.copy(_identity).slerp(_qFull, factor);
  out.copy(_zee).applyQuaternion(_qClamped);
  return out;
}

function dirFromYawPitch(yawRad, pitchRad, out) {
  const cosPitch = Math.cos(pitchRad);
  out.set(-Math.sin(yawRad) * cosPitch, Math.sin(pitchRad), Math.cos(yawRad) * cosPitch);
  return out;
}

export class OrbitController {
  constructor({ limitDeg = PARALLAX.MAX_ANGLE_DEG, onModeChange = () => {} } = {}) {
    this.limit = limitDeg * DEG;
    this.viewDistance = PARALLAX.VIEW_DISTANCE;
    this.parallaxGain = PARALLAX.PARALLAX_GAIN;
    this.invertYaw = PARALLAX.INVERT_YAW;
    this.invertPitch = PARALLAX.INVERT_PITCH;
    this.useQuatGyro = PARALLAX.USE_QUAT_GYRO;
    this.extraRotate = PARALLAX.EXTRA_ROTATE_DEG * DEG;
    this.horizontalSquash = PARALLAX.HORIZONTAL_SQUASH;
    this.rotateStiffness = PARALLAX.ROTATE_STIFFNESS;
    this.rotateDamping = PARALLAX.ROTATE_DAMPING;
    this.onModeChange = onModeChange;

    this.mode = 'idle';
    this.targetYaw = 0;
    this.targetPitch = 0;

    this._targetDir = new THREE.Vector3(0, 0, 1);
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
    const gain = this.parallaxGain;
    const yaw = clamp(this.targetYaw * gain, -this.limit, this.limit);
    const pitch = clamp(this.targetPitch * gain, -this.limit, this.limit);
    this._yawTarget = yaw;
    this._pitchTarget = pitch;
    dirFromYawPitch(yaw, pitch, this._targetDir);
  }

  _updateAnglesFromDir() {
    const dir = this._targetDir;
    const pitch = Math.asin(clamp(dir.y, -1, 1));
    const yaw = Math.atan2(-dir.x, dir.z);
    const yawClamped = clamp(yaw, -this.limit, this.limit);
    const pitchClamped = clamp(pitch, -this.limit, this.limit);
    this.targetYaw = yawClamped;
    this.targetPitch = pitchClamped;
    this._yawTarget = yawClamped;
    this._pitchTarget = pitchClamped;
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

      limitTowardEye(local, this.limit, this.parallaxGain, this._targetDir);
      this._updateAnglesFromDir();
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
    this._targetDir.set(0, 0, 1);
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

    const eyeSmoothing = 1 - Math.exp(-dt * 8);
    this._yaw += (this._yawTarget - this._yaw) * eyeSmoothing;
    this._pitch += (this._pitchTarget - this._pitch) * eyeSmoothing;

    const k = this.rotateStiffness;
    const c = 2 * this.rotateDamping * Math.sqrt(k);
    this._rotYawVel += (k * (this._yaw - this._rotYaw) - c * this._rotYawVel) * dt;
    this._rotPitchVel += (k * (this._pitch - this._rotPitch) - c * this._rotPitchVel) * dt;
    this._rotYaw = clamp(this._rotYaw + this._rotYawVel * dt, -this.limit, this.limit);
    this._rotPitch = clamp(this._rotPitch + this._rotPitchVel * dt, -this.limit, this.limit);

    this._applyState();
  }

  _applyState() {
    const yaw = this._yaw;
    const pitch = this._pitch;
    const cosPitch = Math.cos(pitch);
    const sinYaw = Math.sin(yaw);
    const squash = this.mode === 'gyro' ? this.horizontalSquash : 0;
    const xScale = Math.sqrt(1 - squash * sinYaw * sinYaw);

    this.eye.set(
      -Math.sin(yaw) * cosPitch * this.viewDistance * xScale,
      Math.sin(pitch) * this.viewDistance,
      Math.cos(yaw) * cosPitch * this.viewDistance,
    );

    this.rotate.yaw = this._rotYaw * this.extraRotate;
    this.rotate.pitch = this._rotPitch * this.extraRotate;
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
