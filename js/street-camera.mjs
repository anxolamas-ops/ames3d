export const STREET_EYE_HEIGHT = 1.65;
export const STREET_MIN_PITCH = -0.72;
export const STREET_MAX_PITCH = Math.PI / 2 - 0.02;

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function footprintContains(x, z, footprints) {
  for (const polygon of footprints || []) {
    if (!Array.isArray(polygon) || polygon.length < 3) continue;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [xi, zi] = polygon[i], [xj, zj] = polygon[j];
      const cross = (x - xi) * (zj - zi) - (z - zi) * (xj - xi);
      const dot = (x - xi) * (x - xj) + (z - zi) * (z - zj);
      if (Math.abs(cross) < 1e-7 && dot <= 1e-7) return true;
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

export function createStreetCamera({ capturePose, restorePose, setEye, getAngles, setAngles, setMode, heightAt, footprints }) {
  let mode = 'flight';
  let flightPose = null;
  let yaw = 0, pitch = 0;

  const assess = point => {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z)) return { valid: false, reason: 'ground' };
    if (footprintContains(point.x, point.z, footprints)) return { valid: false, reason: 'building' };
    return { valid: true, reason: '' };
  };

  return {
    get mode() { return mode; },
    assess,
    beginSelection() {
      if (mode !== 'flight') return false;
      flightPose = capturePose();
      mode = 'selecting';
      setMode(mode);
      return true;
    },
    placeKnownView(point) {
      if (mode !== 'flight') return { placed: false, reason: 'inactive' };
      const result = assess(point);
      if (!result.valid) return { placed: false, reason: result.reason };
      if (!Number.isFinite(point.eyeHeight) || point.eyeHeight <= 0 ||
          !Number.isFinite(point.yaw) || !Number.isFinite(point.pitch) ||
          point.pitch < STREET_MIN_PITCH || point.pitch > STREET_MAX_PITCH) {
        return { placed: false, reason: 'view' };
      }
      const groundHeight = heightAt(point.x, point.z);
      const eye = { x: point.x, y: groundHeight + point.eyeHeight, z: point.z };
      if (!Number.isFinite(groundHeight) || !Number.isFinite(eye.y)) return { placed: false, reason: 'ground' };
      flightPose = capturePose();
      yaw = point.yaw;
      pitch = point.pitch;
      setEye(eye);
      setAngles(yaw, pitch);
      mode = 'street';
      setMode(mode);
      return { placed: true, eye };
    },
    place(point) {
      if (mode !== 'selecting') return { placed: false, reason: 'inactive' };
      const result = assess(point);
      if (!result.valid) return { placed: false, reason: result.reason };
      const angles = getAngles();
      yaw = Number.isFinite(angles?.yaw) ? angles.yaw : 0;
      pitch = clamp(Number.isFinite(angles?.pitch) ? angles.pitch : 0, STREET_MIN_PITCH, STREET_MAX_PITCH);
      const eye = { x: point.x, y: heightAt(point.x, point.z) + STREET_EYE_HEIGHT, z: point.z };
      setEye(eye);
      setAngles(yaw, pitch);
      mode = 'street';
      setMode(mode);
      return { placed: true, eye };
    },
    cancelSelection() {
      if (mode !== 'selecting') return false;
      mode = 'flight';
      flightPose = null;
      setMode(mode);
      return true;
    },
    drag(dx, dy, sensitivity = 0.004) {
      if (mode !== 'street' || !Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      yaw -= dx * sensitivity;
      pitch = clamp(pitch + dy * sensitivity, STREET_MIN_PITCH, STREET_MAX_PITCH);
      setAngles(yaw, pitch);
      return true;
    },
    returnToFlight() {
      if (mode === 'flight') return false;
      if (flightPose) restorePose(flightPose);
      flightPose = null;
      mode = 'flight';
      setMode(mode);
      return true;
    },
  };
}
