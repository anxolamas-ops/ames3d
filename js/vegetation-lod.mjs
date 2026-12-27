export const LOD_TRANSITION_WIDTH = 40;

export function lodNearWeight(distance, far, forced = -1) {
  if (forced === 0) return 1;
  if (forced === 1) return 0;
  const t = Math.max(0, Math.min(1, (distance - (far - LOD_TRANSITION_WIDTH / 2)) / LOD_TRANSITION_WIDTH));
  return 1 - t * t * (3 - 2 * t);
}

export function lodVisibility(distance, far, ready, forced = -1) {
  if (forced === 1) return { near: false, far: true };
  if (!ready) return { near: false, far: true };
  if (forced === 0) return { near: true, far: false };
  return {
    near: distance < far + LOD_TRANSITION_WIDTH / 2,
    far: distance > far - LOD_TRANSITION_WIDTH / 2,
  };
}
