import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { createStreetCamera } from './street-camera.mjs';
import { resolveNavigationBounds, rayBoundsInterval } from './navigation-bounds.mjs';

// Navegación tipo Google Earth: arrastrar = mover, roda = zoom cara ao cursor,
// botón dereito / Maiús+arrastrar = rotar e inclinar, dobre clic = voar ao punto.
export function createExplore(camera, dom, world, scene, footprints = [], onStreetMode = () => {}, onToast = () => {}) {
  const hAt = world.heightAt;
  const bounds = resolveNavigationBounds(world, 5);
  let controls;
  const newControls = (enabled, target) => {
    const nextTarget = target?.clone() || controls?.target.clone();
    controls?.dispose();
    controls = new MapControls(camera, dom);
    Object.assign(controls, {
      enableDamping: true, dampingFactor: 0.1, screenSpacePanning: false, zoomToCursor: true,
      minDistance: 4, maxDistance: 2200, maxPolarAngle: 1.52, zoomSpeed: 1.2, rotateSpeed: 0.6,
    });
    if (nextTarget) {
      controls.target.copy(nextTarget);
      camera.lookAt(controls.target);
      camera.updateMatrixWorld();
    }
    controls.enabled = enabled;
  };
  newControls(false);

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  // intersección do raio co terreo (marcha + bisección sobre o MDT)
  function pick(ev) {
    const r = dom.getBoundingClientRect();
    ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    camera.updateMatrixWorld();
    ray.setFromCamera(ndc, camera);
    const o = ray.ray.origin, d = ray.ray.direction, p = new THREE.Vector3();
    const interval = rayBoundsInterval(o, d, bounds);
    if (!interval) return null;
    let t0 = interval.entry === 0 ? Math.min(1, interval.exit) : interval.entry;
    const sample = t => {
      p.copy(o).addScaledVector(d, t);
      // Roundoff at a slab boundary must not sample outside the terrain.
      p.x = THREE.MathUtils.clamp(p.x, bounds.xmin, bounds.xmax);
      p.z = THREE.MathUtils.clamp(p.z, bounds.zmin, bounds.zmax);
      return p.y - hAt(p.x, p.z);
    };
    if (sample(t0) < 0) return null;
    while (t0 < interval.exit) {
      let t = Math.min(interval.exit, t0 + Math.max(0.5, t0 * 0.01));
      if (sample(t) < 0) {
        for (let i = 0; i < 20; i++) {
          const m = (t0 + t) / 2;
          if (sample(m) < 0) t = m; else t0 = m;
        }
        sample(t);
        return p;
      }
      t0 = t;
    }
    return null;
  }

  let fly = null, marker = null;
  const look = new THREE.Vector3();
  const streetCamera = createStreetCamera({
    capturePose: () => ({ position: camera.position.clone(), target: controls.target.clone() }),
    restorePose: pose => {
      camera.position.copy(pose.position);
      controls.target.copy(pose.target);
      camera.lookAt(controls.target);
      camera.updateMatrixWorld();
    },
    setEye: eye => camera.position.set(eye.x, eye.y, eye.z),
    getAngles: () => {
      camera.getWorldDirection(look);
      return { yaw: Math.atan2(look.x, -look.z), pitch: Math.atan2(look.y, Math.hypot(look.x, look.z)) };
    },
    setAngles: (yaw, pitch) => {
      look.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
      controls.target.copy(camera.position).addScaledVector(look, 12);
      camera.lookAt(controls.target);
      camera.updateMatrixWorld();
    },
    setMode: mode => {
      if (mode === 'selecting') {
        fly = null;
        newControls(false);
        if (marker) marker.visible = false;
      } else if (mode === 'flight') {
        newControls(true);
        if (marker) marker.visible = false;
      } else {
        controls.enabled = false;
        if (marker) marker.visible = false;
      }
      onStreetMode(mode);
    },
    heightAt: hAt,
    footprints: [...footprints, ...(world.north?.footprints || [])],
  });

  if (scene) {
    marker = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.8, 24), new THREE.MeshBasicMaterial({
      color: 0x42e6ff, side: THREE.DoubleSide, depthWrite: false,
    }));
    ring.rotation.x = -Math.PI / 2;
    const center = new THREE.Mesh(new THREE.CircleGeometry(0.13, 12), new THREE.MeshBasicMaterial({
      color: 0xffffff, side: THREE.DoubleSide, depthWrite: false,
    }));
    center.rotation.x = -Math.PI / 2;
    marker.add(ring, center);
    marker.visible = false;
    scene.add(marker);
  }

  let lastPickAt = -Infinity, lastPreview = '';
  const previewGround = ev => {
    const point = pick(ev);
    const status = streetCamera.assess(point);
    if (marker) {
      marker.visible = !!point;
      if (point) {
        marker.position.set(point.x, point.y + 0.06, point.z);
        marker.children[0].material.color.set(status.reason === 'building' ? 0xff5364 : 0x42e6ff);
      }
    }
    const message = !point ? '' : status.reason === 'building'
      ? 'Pegada dun edificio: non se pode situar a cámara nun tellado.'
      : 'Terreo ou vía válidos; fai clic para situar a cámara.';
    if (message && message !== lastPreview) onToast(message);
    lastPreview = message;
  };
  dom.addEventListener('pointermove', ev => {
    if (streetCamera.mode === 'selecting') {
      const now = performance.now();
      if (now - lastPickAt >= 40) { lastPickAt = now; previewGround(ev); }
    }
  });
  dom.addEventListener('click', ev => {
    if (streetCamera.mode !== 'selecting' || ev.button !== 0) return;
    ev.preventDefault(); ev.stopImmediatePropagation();
    const point = pick(ev), result = streetCamera.place(point);
    if (!result.placed) {
      onToast(result.reason === 'building'
        ? 'Pegada dun edificio: non se pode situar a cámara nun tellado; non se moveu.'
        : 'Non se atopou terreo baixo o cursor; non se moveu a cámara.');
      return;
    }
    lastPreview = '';
    onToast('Cámara situada a 1,65 m; arrastra para xirar e inclinar.');
  });

  let dragPointer = null, lastPointerX = 0, lastPointerY = 0;
  dom.addEventListener('pointerdown', ev => {
    if (streetCamera.mode !== 'street' || ev.button !== 0) return;
    dragPointer = ev.pointerId;
    lastPointerX = ev.clientX; lastPointerY = ev.clientY;
    dom.setPointerCapture?.(ev.pointerId);
    ev.preventDefault();
  });
  dom.addEventListener('pointermove', ev => {
    if (streetCamera.mode !== 'street' || dragPointer !== ev.pointerId) return;
    streetCamera.drag(ev.clientX - lastPointerX, ev.clientY - lastPointerY);
    lastPointerX = ev.clientX; lastPointerY = ev.clientY;
    ev.preventDefault();
  });
  const endStreetDrag = ev => { if (dragPointer === ev.pointerId) dragPointer = null; };
  dom.addEventListener('pointerup', endStreetDrag);
  dom.addEventListener('pointercancel', endStreetDrag);

  dom.addEventListener('dblclick', ev => {
    if (!controls.enabled || streetCamera.mode !== 'flight') return;
    const p = pick(ev);
    if (!p) return;
    const dist = camera.position.distanceTo(controls.target);
    fly = { t: 0, a: controls.target.clone(), b: p, d0: dist, d1: Math.max(25, dist * 0.4) };
  });

  const off = new THREE.Vector3(), fwd = new THREE.Vector3(), side = new THREE.Vector3();
  function update(dt, K) {
    if (streetCamera.mode !== 'flight') return;
    const tg = controls.target;
    if (fly) {
      fly.t = Math.min(1, fly.t + dt / 0.9);
      const e = fly.t * fly.t * (3 - 2 * fly.t);
      off.subVectors(camera.position, tg).normalize();
      tg.lerpVectors(fly.a, fly.b, e);
      camera.position.copy(tg).addScaledVector(off, THREE.MathUtils.lerp(fly.d0, fly.d1, e));
      if (fly.t >= 1) fly = null;
    }
    // teclado: WASD / frechas moven o punto de mira, á velocidade proporcional á altura
    const dist = camera.position.distanceTo(tg);
    fwd.subVectors(tg, camera.position).setY(0).normalize();
    side.set(-fwd.z, 0, fwd.x);
    const v = dist * 0.9 * dt, mv = new THREE.Vector3();
    if (K.KeyW || K.ArrowUp) mv.add(fwd);
    if (K.KeyS || K.ArrowDown) mv.sub(fwd);
    if (K.KeyD || K.ArrowRight) mv.add(side);
    if (K.KeyA || K.ArrowLeft) mv.sub(side);
    if (mv.lengthSq()) { mv.normalize().multiplyScalar(v); tg.add(mv); camera.position.add(mv); }

    controls.update(dt);
    // o punto de mira pégase ao chan e non sae da zona
    const cx = THREE.MathUtils.clamp(tg.x, bounds.xmin, bounds.xmax), cz = THREE.MathUtils.clamp(tg.z, bounds.zmin, bounds.zmax);
    camera.position.x += cx - tg.x; camera.position.z += cz - tg.z;
    tg.x = cx; tg.z = cz;
    const gy = hAt(tg.x, tg.z), dy = gy - tg.y;
    const k = Math.min(1, dt * 8);
    tg.y += dy * k; camera.position.y += dy * k;
    // a cámara nunca baixo o terreo
    const floor = hAt(camera.position.x, camera.position.z) + 2;
    if (camera.position.y < floor) camera.position.y = floor;
  }

  return {
    get controls() { return controls; }, update,
    get enabled() { return controls.enabled; },
    get streetMode() { return streetCamera.mode; },
    beginStreetSelection() { lastPreview = ''; lastPickAt = -Infinity; return streetCamera.beginSelection(); },
    cancelStreetSelection() { return streetCamera.cancelSelection(); },
    returnToFlight() { return streetCamera.returnToFlight(); },
    placeKnownView(point) {
      if (streetCamera.mode !== 'flight') streetCamera.returnToFlight();
      const result = streetCamera.placeKnownView(point);
      if (result.placed) fly = null;
      return result;
    },
    enable(on) {
      if (streetCamera.mode !== 'flight') streetCamera.returnToFlight();
      fly = null;
      if (controls.enabled !== on) newControls(on);
    },
    pick,
    // voo suave ata (x, z) quedando a distancia dist do punto
    flyTo(x, z, dist) {
      if (streetCamera.mode !== 'flight') streetCamera.returnToFlight();
      const d0 = camera.position.distanceTo(controls.target);
      fly = { t: 0, a: controls.target.clone(), b: new THREE.Vector3(x, hAt(x, z), z), d0, d1: dist ?? d0 };
    },
    // sitúa a vista mirando a (x, z) desde a dirección h
    lookAt(x, z, h, dist = 180, elev = 0.75) {
      if (streetCamera.mode !== 'flight') streetCamera.returnToFlight();
      const y = hAt(x, z);
      controls.target.set(x, y, z);
      const hd = dist * Math.cos(elev);
      camera.position.set(x - Math.sin(h) * hd, y + dist * Math.sin(elev), z - Math.cos(h) * hd);
      camera.lookAt(controls.target);
      controls.update();
    },
    // estado equivalente ao do coche para o minimapa/HUD
    state() {
      const tg = controls.target;
      if (streetCamera.mode === 'street') {
        camera.getWorldDirection(fwd);
        return { x: camera.position.x, z: camera.position.z, h: Math.atan2(fwd.x, fwd.z), v: 0 };
      }
      fwd.subVectors(tg, camera.position);
      return { x: tg.x, z: tg.z, h: Math.atan2(fwd.x, fwd.z), v: 0 };
    },
  };
}
