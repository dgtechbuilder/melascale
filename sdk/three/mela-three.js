/*! Mela Scale for three.js (r125+). Automatic impressions and viewability for meshes.
 *
 *   import * as THREE from "three";
 *   import MelaScale from "./mela-sdk.mjs";
 *   import { createThreeTracker } from "./mela-three.js";
 *
 *   const mela = MelaScale.init({ endpoint, apiKey });
 *   const placements = createThreeTracker(THREE, mela, camera, { scene });   // scene only needed for occlusion
 *   placements.track(billboardMesh, "coastal-market-billboard");
 *
 *   renderer.setAnimationLoop(() => {
 *     renderer.render(scene, camera);
 *     placements.update();                       // after render, once per frame
 *   });
 *
 *   // player clicks the billboard (your raycast):  placements.interaction(billboardMesh);
 *
 * Visible fraction = how much of the object's screen-space bounding box is inside the viewport,
 * 0 when the object or a parent is hidden, or smaller than minScreenFraction of the screen.
 * With { occlusion: true, scene } a ray from the camera to the object's centre must hit the
 * object first. It's an estimate, in line with how most in-game ad measurement works.
 */

export function createThreeTracker(THREE, mela, camera, options) {
  const opts = Object.assign({ threshold: 0.5, minMs: 1000, minScreenFraction: 0.0025, occlusion: false, scene: null }, options || {});
  if (opts.occlusion && !opts.scene) throw new Error("createThreeTracker: occlusion needs { scene }");
  const items = new Map();
  const box = new THREE.Box3();
  const corner = new THREE.Vector3();
  const center = new THREE.Vector3();
  const ray = opts.occlusion ? new THREE.Raycaster() : null;
  const ndc = new THREE.Vector2();

  function shownInScene(object) {
    for (let o = object; o; o = o.parent) if (!o.visible) return false;
    return true;
  }

  function isPartOf(hit, object) {
    for (let o = hit; o; o = o.parent) if (o === object) return true;
    return false;
  }

  /* 0..1 share of the object's projected bounding box inside the viewport. */
  function visibleFraction(object) {
    if (!shownInScene(object)) return 0;
    box.setFromObject(object);
    if (box.isEmpty()) return 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, front = 0, inDepth = 0;
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
      corner.applyMatrix4(camera.matrixWorldInverse);
      if (camera.isPerspectiveCamera && corner.z >= -camera.near) continue; // behind the camera
      front++;
      corner.applyMatrix4(camera.projectionMatrix);
      if (corner.z >= -1 && corner.z <= 1) inDepth++;
      minX = Math.min(minX, corner.x); maxX = Math.max(maxX, corner.x);
      minY = Math.min(minY, corner.y); maxY = Math.max(maxY, corner.y);
    }
    if (!front || !inDepth) return 0;
    const full = (maxX - minX) * (maxY - minY);
    if (!(full > 0)) return 0;
    const w = Math.min(maxX, 1) - Math.max(minX, -1);
    const h = Math.min(maxY, 1) - Math.max(minY, -1);
    if (w <= 0 || h <= 0) return 0;
    const onScreen = w * h;
    if (onScreen / 4 < opts.minScreenFraction) return 0; // the viewport is 2×2 in NDC
    let fraction = Math.min(1, onScreen / full);
    if (ray) {
      box.getCenter(center);
      center.project(camera);
      ndc.set(Math.max(-1, Math.min(1, center.x)), Math.max(-1, Math.min(1, center.y)));
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObject(opts.scene, true);
      const first = hits.find(h => shownInScene(h.object));
      if (first && !isPartOf(first.object, object)) fraction = 0;
    }
    return fraction;
  }

  return {
    track(object, placementKey, o) {
      const tracker = mela.placement(placementKey, Object.assign({ threshold: opts.threshold, minMs: opts.minMs }, o || {}));
      items.set(object, tracker);
      return tracker;
    },
    untrack(object) { items.delete(object); },
    /* Call once per frame, after rendering. nowMs is for tests. */
    update(nowMs) {
      camera.updateMatrixWorld();
      for (const [object, tracker] of items) tracker.update(visibleFraction(object), nowMs);
    },
    interaction(object, props) { const t = items.get(object); if (t) t.interaction(props); },
    click(object, props) { const t = items.get(object); if (t) t.click(props); },
    visibleFraction,
  };
}
