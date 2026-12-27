import { buildRoadRibbonRun, buildRoadSurfaceBatches, buildRoadSurfaceMeshes, clipPolylineToRect, clipSurfaceMeshToRect, roadSurfaceBounds } from './road-topology.mjs';
import { applyRoadClearances } from './road-clearance.mjs';
import { applyRoadSurfaceCorrections } from './site-corrections.mjs';

// The exact R5 construction, shared by offline preparation and the explicit live diagnostic.
export function prepareRoadGeometry(world, triangulateShape) {
  const { W, H, heightAt } = world, roads = applyRoadClearances(world.props.roads, world.siteCorrections), water = world.props.water || [];
  const bounds = { minX: -W / 2, maxX: W / 2, minZ: -H / 2, maxZ: H / 2 };
  const surfaceBounds = roadSurfaceBounds(bounds, roads, water);
  const topology = buildRoadSurfaceMeshes(roads, surfaceBounds, { heightAt, triangulateShape });
  if (!topology.valid) throw new Error(`Malla viaria incompleta: ${JSON.stringify(topology.ribbonFailures.slice(0, 5))}`);
  const surfaceCorrections = applyRoadSurfaceCorrections(topology, roads, world.siteCorrections);
  const result = buildRoadSurfaceBatches(roads, topology, bounds, {
    terrain: { GS: world.GS, I0: world.I0, J0: world.J0, heightAt },
  });
  if (!result.valid) throw new Error(`Mallas viarias finais inválidas: ${JSON.stringify(result.failures.slice(0, 5))} ${JSON.stringify(Object.values(result.batches).map(b => ({ surface: b.surface, reason: b.reason, details: b.details })))}`);
  const mesh = batch => {
    if (!batch.valid || !batch.complete) throw new Error(`Lote viario incompleto: ${batch.reason}`);
    return { renderPositions: Float32Array.from(batch.renderPositions || batch.positions),
      aRd: Float32Array.from(batch.aRd), indices: Uint32Array.from(batch.indices),
      positionOrigin: batch.positionOrigin || [0, 0, 0], valid: true, complete: true };
  };
  let waterMesh = null;
  if (water.length) {
    const positions = [], aRd = [], indices = [];
    for (const road of water) for (const points of clipPolylineToRect(road.p, surfaceBounds)) {
      const along = [0];
      for (let i = 1; i < points.length; i++) along.push(along[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
      const ribbon = buildRoadRibbonRun({ points, along }, { halfWidth: (road.w || 1.5) / 2,
        shoulder: 0.3, lift: 0.1, type: 2, heightAt, triangulateShape });
      if (!ribbon.valid) throw new Error(`Regato inválido: ${ribbon.reason}`);
      const base = positions.length / 3;
      for (const value of ribbon.positions) positions.push(value);
      for (const value of ribbon.aRd) aRd.push(value);
      for (const index of ribbon.indices) indices.push(base + index);
    }
    const clipped = clipSurfaceMeshToRect({ positions, aRd, indices }, bounds);
    if (!clipped.valid) throw new Error(`Regato recortado inválido: ${clipped.reason}`);
    waterMesh = mesh({ ...clipped, complete: true });
  }
  return { batches: { paved: mesh(result.batches.paved), dirt: mesh(result.batches.dirt), water: waterMesh },
    surfaceCorrections, topology };
}