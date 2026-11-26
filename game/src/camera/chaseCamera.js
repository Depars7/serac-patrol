// Serac Patrol — chase / cockpit camera.
// Original code written for this project. Works with a three.js PerspectiveCamera
// and an Object3D plane group; no three.js import needed (uses the objects' own
// methods: position, quaternion, lookAt). Frame-rate-independent smoothing via
// 1 - exp(-rate * dt) per the camera-systems skill — never a fixed per-frame lerp.
// Terrain clamp keeps the camera above the ground; no gimbal flips: orientation
// is built from the plane's quaternion / a clamped forward vector, never raw Euler
// accumulation.

const DEG = Math.PI / 180;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

// Forward vector (unit) from heading/pitch in RADIANS (the flight model's
// convention everywhere: heading 0 = -Z, heading grows clockwise from above).
function forwardFromHeadingPitch(heading, pitch) {
  const h = heading || 0;
  const p = pitch || 0;
  const cp = Math.cos(p);
  return {
    x: -Math.sin(h) * cp,
    y: Math.sin(p),
    z: -Math.cos(h) * cp,
  };
}

export function createChaseCamera(camera, terrainHeightAt) {
  const tmpPos = { x: 0, y: 0, z: 0 };
  const lookTarget = { x: 0, y: 0, z: 0 };
  let smoothed = null; // {x,y,z} smoothed camera position
  let lastMode = null;
  let initialized = false;

  function groundAt(x, z) {
    try {
      const g = terrainHeightAt ? terrainHeightAt(x, z) : 0;
      return typeof g === 'number' && Number.isFinite(g) ? g : 0;
    } catch (e) {
      return 0;
    }
  }

  function snapTo(x, y, z) {
    smoothed = { x, y, z };
    camera.position.set(x, y, z);
    initialized = true;
  }

  function update(planeGroup, flightState, mode, dt) {
    if (!planeGroup || !planeGroup.position || !flightState) return;
    const step = Math.max(0, Math.min(dt || 0.016, 0.1)); // clamp huge steps (tab switch)
    const px = planeGroup.position.x;
    const py = planeGroup.position.y;
    const pz = planeGroup.position.z;
    const fwd = forwardFromHeadingPitch(flightState.heading, flightState.pitch);

    if (mode !== lastMode) {
      lastMode = mode;
      initialized = false; // hard-cut on mode switch: no slingshot across the scene
    }

    if (mode === 'cockpit') {
      // Cockpit: eye point slightly forward and above the plane origin, rotated
      // with the aircraft. Prefer the plane's quaternion so roll is honoured.
      let ex = px + fwd.x * 1.9, ey = py + 0.62, ez = pz + fwd.z * 1.9;
      if (planeGroup.quaternion) {
        // Local cockpit offset (forward 1.9, up 0.62 — eye low, just above the
        // cowling, so the red nose + spinner read as a wedge in the lower
        // frame instead of falling below it: from y=1.05 the nose tip sat
        // ~44 deg below the eye, outside the 30 deg half-FOV, and no
        // airframe was visible at all. Nose tip (y=0, 1.1 m ahead of the
        // eye) now sits ~29 deg down, just inside the frame. Moving the eye
        // back to 1.35 / up to 0.72 was tried and REVERTED: the fuselage top
        // then filled the whole lower half as a flat red mass.)
        // Standard rotation v' = v + 2 * cross(q.xyz, cross(q.xyz, v) + q.w * v).
        const q = planeGroup.quaternion;
        const ox = 0, oy = 0.62, oz = -1.9; // three.js: aircraft nose is -Z locally
        const cx = q.y * oz - q.z * oy;
        const cy = q.z * ox - q.x * oz;
        const cz = q.x * oy - q.y * ox;
        const tx = cx + q.w * ox;
        const ty = cy + q.w * oy;
        const tz = cz + q.w * oz;
        ex = px + ox + 2 * (q.y * tz - q.z * ty);
        ey = py + oy + 2 * (q.z * tx - q.x * tz);
        ez = pz + oz + 2 * (q.x * ty - q.y * tx);
      }
      if (!initialized) {
        snapTo(ex, ey, ez);
      } else {
        // NO position smoothing in cockpit: the eye is rigidly mounted to the
        // airframe, so it must sit exactly on its mount every frame. Even the
        // old 18/s rate lagged ~10 m at 3 fps (and ~2.6 m at 60 fps), which let
        // the red wing fill the live view while the frozen preset looked clean.
        // Snapping also makes the live cockpit match the ?shot= preset exactly.
        smoothed = { x: ex, y: ey, z: ez };
        camera.position.set(ex, ey, ez);
      }
      // Look straight along the aircraft forward vector, pitched a touch
      // down (-0.15 rad): in a landing shot this lifts the cowling/spinner
      // from the bottom edge into the frame, and in normal cockpit play it
      // is the usual slight nose-down view of the runway. Up stays world-up
      // blended with the plane roll via the quaternion when available.
      const lookFwd = forwardFromHeadingPitch(flightState.heading, (flightState.pitch || 0) - 0.15);
      lookTarget.x = camera.position.x + lookFwd.x * 50;
      lookTarget.y = camera.position.y + lookFwd.y * 50;
      lookTarget.z = camera.position.z + lookFwd.z * 50;
      camera.lookAt(lookTarget.x, lookTarget.y, lookTarget.z);
      if (planeGroup.quaternion) {
        // Roll the view with the aircraft: rotate the camera around its own
        // forward axis by the plane roll. lookAt already aimed us; apply roll
        // as a post-rotation so the horizon banks with the plane.
        const roll = flightState.roll || 0;
        camera.rotateZ(-roll);
      }
      return;
    }

    // --- Chase 3/4 mode: front-left quarter --------------------------------
    // Camera at plane.pos + R(heading + 2.4 rad) * 14 m + (0, 2.5, 0), looking
    // at plane.pos + fwd * 12: the plane reads in 3/4 (prop disc, skis,
    // struts visible) with the ring and the slope beyond it. Same smoothing
    // (rate 6) and terrain clamp as the rear chase.
    if (mode === 'chase3q') {
      const q = flightState.heading + 2.4;
      tmpPos.x = px - Math.sin(q) * 14;
      tmpPos.y = py + 2.5;
      tmpPos.z = pz - Math.cos(q) * 14;
      const minYq = groundAt(tmpPos.x, tmpPos.z) + 2;
      if (tmpPos.y < minYq) tmpPos.y = minYq;
      const dqx = tmpPos.x - px, dqy = tmpPos.y - py, dqz = tmpPos.z - pz;
      const dq2 = dqx * dqx + dqy * dqy + dqz * dqz;
      if (dq2 < 9 && dq2 > 1e-6) {
        const dd = Math.sqrt(dq2);
        const push = 3.0 / dd;
        tmpPos.x = px + dqx * push;
        tmpPos.y = py + dqy * push;
        tmpPos.z = pz + dqz * push;
        const minYq2 = groundAt(tmpPos.x, tmpPos.z) + 2;
        if (tmpPos.y < minYq2) tmpPos.y = minYq2;
      }
      if (!initialized) {
        snapTo(tmpPos.x, tmpPos.y, tmpPos.z);
      } else {
        const t = 1 - Math.exp(-6 * step);
        smoothed.x += (tmpPos.x - smoothed.x) * t;
        smoothed.y += (tmpPos.y - smoothed.y) * t;
        smoothed.z += (tmpPos.z - smoothed.z) * t;
        const cy = groundAt(smoothed.x, smoothed.z) + 2;
        if (smoothed.y < cy) smoothed.y = cy;
        camera.position.set(smoothed.x, smoothed.y, smoothed.z);
      }
      lookTarget.x = px + fwd.x * 12;
      lookTarget.y = py + fwd.y * 12 + 0.8;
      lookTarget.z = pz + fwd.z * 12;
      camera.lookAt(lookTarget.x, lookTarget.y, lookTarget.z);
      return;
    }

    // --- Chase mode (default) ---
    const dist = 13;
    const height = 3.6;
    const speed = flightState.airspeed || 0;
    // Faster flight = camera sits a touch further back and looks further ahead.
    const dynDist = dist + clamp(speed * 0.03, 0, 3);
    const lookAhead = 10 + clamp(speed * 0.25, 0, 12);

    tmpPos.x = px - fwd.x * dynDist;
    tmpPos.y = py - fwd.y * dynDist + height;
    tmpPos.z = pz - fwd.z * dynDist;

    // Never below terrain (+2 m clearance) and never inside the aircraft.
    const minY = groundAt(tmpPos.x, tmpPos.z) + 2;
    if (tmpPos.y < minY) tmpPos.y = minY;
    const dx = tmpPos.x - px, dy = tmpPos.y - py, dz = tmpPos.z - pz;
    const d2 = dx * dx + dy * dy + dz * dz;
    const minD = 3.0;
    if (d2 < minD * minD && d2 > 1e-6) {
      const d = Math.sqrt(d2);
      const push = minD / d;
      tmpPos.x = px + dx * push;
      tmpPos.y = py + dy * push;
      tmpPos.z = pz + dz * push;
      const minY2 = groundAt(tmpPos.x, tmpPos.z) + 2;
      if (tmpPos.y < minY2) tmpPos.y = minY2;
    }

    if (!initialized) {
      snapTo(tmpPos.x, tmpPos.y, tmpPos.z);
    } else {
      const t = 1 - Math.exp(-6 * step); // rate 6: smooth but responsive
      smoothed.x += (tmpPos.x - smoothed.x) * t;
      smoothed.y += (tmpPos.y - smoothed.y) * t;
      smoothed.z += (tmpPos.z - smoothed.z) * t;
      // Re-clamp after smoothing so interpolation never dips under terrain.
      const cy = groundAt(smoothed.x, smoothed.z) + 2;
      if (smoothed.y < cy) smoothed.y = cy;
      camera.position.set(smoothed.x, smoothed.y, smoothed.z);
    }

    // Look ahead of the aircraft along its direction of travel.
    lookTarget.x = px + fwd.x * lookAhead;
    lookTarget.y = py + fwd.y * lookAhead + 0.8;
    lookTarget.z = pz + fwd.z * lookAhead;
    camera.lookAt(lookTarget.x, lookTarget.y, lookTarget.z);
  }

  return { update };
}
