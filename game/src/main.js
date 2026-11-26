// Serac Patrol — game bootstrap. Wires the world, flight model, missions,
// HUD, cockpit, cameras, input and audio together and runs the fixed-step loop.
// All game logic lives in the small modules under src/; this file only connects them.
import * as THREE from 'three';
import { createSeededRandom } from './util/seededRandom.js';
import { createTerrain } from './world/terrainGenerator.js';
import { createSky } from './world/skyAndWeather.js';
import { createRunwayLayout } from './world/runwayLayout.js';
import { buildPatrolPlane, updateAircraftVisual } from './aircraft/airframeBuilder.js';
import { createFlightState, stepAerodynamics } from './flight/aerodynamics.js';
import { burnFuel, fuelRemainingPercent, refuelAtHut, estimateRangeKm } from './flight/fuelSystem.js';
import { accumulateIce, applyDeice } from './flight/icingModel.js';
import { applyTurbulenceDamage } from './flight/damageModel.js';
import { MISSIONS, getMissionById } from './missions/missionCatalog.js';
import { createMissionRunner, updateMission, dropCharge, missionStatus, missionDebrief, ringSpawnProgress } from './missions/missionRunner.js';
import { createInstrumentPanel } from './cockpit/instrumentPanel.js';
import { createHeadUpDisplay } from './hud/headUpDisplay.js';
import { createChaseCamera } from './camera/chaseCamera.js';
import { createPilotInput } from './input/pilotInput.js';
import { createAudioEngine } from './audio/engineSynth.js';
import { createMenus } from './ui/menus.js';

const params = new URLSearchParams(window.location.search);
const SEED = Number(params.get('seed') || 1337) || 1337;
const SHOT = params.get('shot') || '';
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TAU = Math.PI * 2;
function wrapAngle(a) { let r = a % TAU; if (r > Math.PI) r -= TAU; if (r < -Math.PI) r += TAU; return r; }
function headingToTarget(from, to) {
  // Heading 0 = -Z, clockwise from above: heading = atan2(-dx, -dz).
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}
function distance3(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// ---------- Renderer / scene ----------
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.5, 9000);
camera.position.set(0, 60, 120);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------- World ----------
const terrain = createTerrain(SEED);
scene.add(terrain.group);
const sky = createSky(scene, SEED);
const layout = createRunwayLayout(scene, terrain);
const plane = buildPatrolPlane();
plane.rotation.order = 'YXZ';
scene.add(plane);

// ---------- UI / input / audio ----------
const uiRoot = document.getElementById('ui');
const panel = createInstrumentPanel(uiRoot);
const hud = createHeadUpDisplay(uiRoot);
const input = createPilotInput(canvas);
const audio = createAudioEngine();
const chaseCamera = createChaseCamera(camera, (x, z) => terrain.heightAt(x, z));

// ---------- Adaptive quality (renderer only — never gameplay) -------------
// Three tiers; the monitor steps down when the frame-time EMA stays over
// budget and steps back up only after sustained headroom, with a cooldown
// between changes. What changes per tier: pixel-ratio cap, shadow-map
// size, visible cloud fraction, instanced-pine fraction. The flight
// model, mission logic and spawn positions are untouched, and ?shot= mode
// locks HIGH so seeded screenshots render identically every run.
const QUALITY_TIERS = [
  { name: 'high', dpr: 1.5, shadow: 2048, clouds: 1, pines: 1 },
  { name: 'medium', dpr: 1.25, shadow: 1024, clouds: 0.66, pines: 0.7 },
  { name: 'low', dpr: 1.0, shadow: 512, clouds: 0.4, pines: 0.45 },
];
let qualityTier = 0;
let qualityLastChangeMs = performance.now();
let qualityFrameMsEma = 16.7;
let qualityFramesSinceEval = 0;
let qualityGoodEvals = 0;
// Instanced pine meshes + their full counts (terrain builds them once;
// the only InstancedMeshes under terrain.group are the three pine layers).
const pineMeshes = [];
terrain.group.traverse((o) => {
  if (o.isInstancedMesh) pineMeshes.push({ mesh: o, full: o.count });
});

function applyQuality(tier) {
  const q = QUALITY_TIERS[tier];
  if (!q) return;
  qualityTier = tier;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.dpr));
  renderer.setSize(window.innerWidth, window.innerHeight);
  const sun = sky.sun;
  if (sun && sun.shadow.mapSize.x !== q.shadow) {
    sun.shadow.mapSize.set(q.shadow, q.shadow);
    // Drop the old shadow map so the next render allocates the new size.
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  sky.clouds.forEach((c, i) => { c.visible = i < Math.ceil(sky.clouds.length * q.clouds); });
  for (const p of pineMeshes) p.mesh.count = Math.max(1, Math.floor(p.full * q.pines));
  qualityLastChangeMs = performance.now();
}

function updateAdaptiveQuality(dtMs, nowMs) {
  if (SHOT) return; // shots lock HIGH for determinism
  qualityFrameMsEma = qualityFrameMsEma * 0.95 + Math.min(dtMs, 100) * 0.05;
  qualityFramesSinceEval += 1;
  if (qualityFramesSinceEval < 120) return; // ~2 s at 60 fps per evaluation
  qualityFramesSinceEval = 0;
  if (nowMs - qualityLastChangeMs < 3000) return; // cooldown between steps
  if (qualityFrameMsEma > 22.2 && qualityTier < QUALITY_TIERS.length - 1) {
    qualityGoodEvals = 0;
    applyQuality(qualityTier + 1);
  } else if (qualityFrameMsEma < 15 && qualityTier > 0) {
    qualityGoodEvals += 1;
    if (qualityGoodEvals >= 2) { // two calm evaluations before stepping up
      qualityGoodEvals = 0;
      applyQuality(qualityTier - 1);
    }
  } else {
    qualityGoodEvals = 0;
  }
}

// ---------- Mission + flight state ----------
let missionDef = MISSIONS[0];
let runner = null;
let state = null;
let rings = []; // {pos, radius, mesh, mat, passed}
let ringGroup = null;
let chargeMeshes = []; // falling charges {mesh, vel}
let burstParticles = []; // avalanche bursts {mesh, life, vel}
let cameraMode = 'chase';
let paused = false;
let started = false;
let debriefShown = false;
let lastLandingGrade = null;
let deicingHeld = false;
let brakesHeld = false;
let flapsOn = false;
let assistFlaps = false; // true only when the assist deployed the flaps itself
let crashSoundPlayed = false;
let stallHornOn = false;
let lastStallHornAt = 0;
let frameCount = 0;
let shotFrozen = false;

const WEATHER_SKY = { clear: 'golden', cloud: 'golden', storm: 'storm', whiteout: 'storm' };
const WEATHER_WIND = {
  clear: { x: 2, z: -1 },
  cloud: { x: 4, z: 2 },
  storm: { x: 9, z: -6 },
  whiteout: { x: 11, z: -8 },
};

function ringPositionsFor(missionId) {
  const h = (x, z, above) => ({ x, z, y: terrain.heightAt(x, z) + above });
  const g = terrain.glacierCenter;
  if (missionId === 'first-light') {
    return [
      { pos: h(g.x - 150, -900, 55), radius: 26 },
      { pos: h(g.x + 80, -350, 55), radius: 26 },
      { pos: h(g.x - 60, 250, 55), radius: 26 },
    ];
  }
  if (missionId === 'controlled-release') {
    return [
      { pos: h(g.x - 120, -1050, 14), radius: 22 },
      { pos: h(g.x + 140, -1250, 14), radius: 22 },
    ];
  }
  if (missionId === 'whiteout-return') {
    return [
      { pos: h(0, 900, 55), radius: 26 },
      { pos: h(0, 480, 45), radius: 26 },
    ];
  }
  if (missionId === 'free-patrol') {
    return [
      { pos: h(-1200, -600, 60), radius: 26 },
      { pos: h(900, -1100, 60), radius: 26 },
      { pos: h(1400, 600, 60), radius: 26 },
      { pos: h(-900, 1100, 60), radius: 26 },
      { pos: h(300, -1600, 60), radius: 26 },
      { pos: h(-1600, 300, 60), radius: 26 },
    ];
  }
  return [];
}

function buildRings(missionId) {
  if (ringGroup) { scene.remove(ringGroup); ringGroup = null; }
  rings = [];
  ringGroup = new THREE.Group();
  for (const def of ringPositionsFor(missionId)) {
    const mat = new THREE.MeshStandardMaterial({
      color: 0xff7722, emissive: 0xff5500, emissiveIntensity: 1.4, roughness: 0.4,
      transparent: true, // spawn-in fade (syncRingVisuals drives opacity)
    });
    const mesh = new THREE.Mesh(new THREE.TorusGeometry(def.radius, 1.4, 10, 36), mat);
    mesh.position.set(def.pos.x, def.pos.y, def.pos.z);
    // Torus default faces +/-Z: the gate reads as a circle on the usual
    // north/south valley approaches.
    ringGroup.add(mesh);
    rings.push({ pos: { ...def.pos }, radius: def.radius, mesh, mat, passed: false });
  }
  scene.add(ringGroup);
}

// Free Patrol progressive rings (missionRunner: only ring 0 is active at
// start; each pass activates the next in fixed index order). The render
// side hides inactive rings and fades/scales a newly spawned ring in from
// ringSpawnProgress() (0 at spawn, ease-out to 1 over RING_SPAWN_IN_S =
// 0.8 s). Pure function of runner state — no rng, fully deterministic —
// and a no-op for other missions, whose rings are all active from the
// start (apart from the same 0.8 s spawn-in at mission start). Reads
// runner.rings directly, the same data missionStatus().rings[i] copies.
function syncRingVisuals() {
  if (!runner || !rings.length) return;
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const rr = runner.rings[i];
    if (!rr) continue;
    r.mesh.visible = rr.active !== false;
    if (r.mesh.visible) {
      const p = ringSpawnProgress(runner, rr);
      r.mesh.scale.setScalar(0.6 + 0.4 * p);
      r.mat.opacity = p;
    }
  }
}

function startMission(missionId) {
  const def = getMissionById(missionId) || MISSIONS[0];
  missionDef = def;
  buildRings(def.id);
  const spawn = def.setup.spawn || { x: 0, y: 0, z: 0, heading: 0 };
  const groundH = terrain.heightAt(spawn.x, spawn.z);
  const airborneSpawn = (spawn.y || 0) > 0;
  state = createFlightState({
    pos: { x: spawn.x, y: airborneSpawn ? groundH + spawn.y : groundH, z: spawn.z },
    heading: spawn.heading || 0,
  });
  state.fuelKg = def.setup.fuelKg || 120;
  state.payloadKg = def.setup.payloadKg || 0;
  if (airborneSpawn) {
    state.onGround = false;
    state._wasAirborne = true; // airborne spawn counts as having flown
    state.altitudeAGL = spawn.y;
    const fwd = { x: -Math.sin(state.heading), z: -Math.cos(state.heading) };
    state.vel.x = fwd.x * 42;
    state.vel.z = fwd.z * 42;
  }
  const rng = createSeededRandom(SEED + def.id.length * 7919);
  runner = createMissionRunner(def, {
    rings: rings.map((r) => ({ pos: r.pos, radius: r.radius, normal: { x: 0, y: 0, z: 1 } })),
    runway: layout.runway,
    glacierStrip: layout.glacierStrip,
    hutStrip: layout.hutStrip,
    spawn: def.setup.spawn,
  }, () => rng.next());
  syncRingVisuals(); // Free Patrol starts with only ring 0 visible
  sky.setWeatherMode(def.setup.timeOfDay === 'dusk' ? 'dusk' : def.setup.timeOfDay === 'night' ? 'night' : (WEATHER_SKY[def.setup.weather] || 'golden'));
  cameraMode = 'chase';
  paused = false;
  flapsOn = false;
  assistFlaps = false;
  input.resetFlightInputs();
  started = true;
  debriefShown = false;
  lastLandingGrade = null;
  crashSoundPlayed = false;
  chargeMeshes = [];
  burstParticles = [];
  hud.showMessage(`${def.name} — ${def.objectives[0].text}`, 5);
  hud.setWarning('');
  menus.hide();
  audio.resume();
  audio.startMusic();
  syncPlaneTransform();
}

function syncPlaneTransform() {
  plane.position.set(state.pos.x, state.pos.y, state.pos.z);
  plane.rotation.set(state.pitch, state.heading, -state.roll);
}

// ---------- Menus ----------
const menus = createMenus(uiRoot, {
  onStartMission: (id) => startMission(id),
  onResume: () => { paused = false; menus.hide(); },
  onRestart: () => startMission(missionDef.id),
  onToggleMute: () => { audio.setMuted(!audio.muted); hud.setMuted(audio.muted); },
  onHelpOpened: () => { paused = true; },
  onToggleAssist: () => { input.setAssist(!input.assist); },
});

// De-ice (G) and brakes are held keys handled here; the input module owns the rest.
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyG' && !deicingHeld) { deicingHeld = true; audio.playDeice(); }
  if (e.code === 'KeyB') brakesHeld = true;
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'KeyG') deicingHeld = false;
  if (e.code === 'KeyB') brakesHeld = false;
});

// ---------- Avalanche / charge visuals ----------
// All randomness here is seeded (deterministic from SEED + position), so
// shot 3 reproduces exactly from seed 1337 — no Math.random() anywhere.
function spawnChargeVisual(fromPos) {
  // ×2.5 the old 1.6×1.6×2.4 m black box (was ~2-3 px at 110 m): safety
  // orange with a blinking emissive dot, so it reads in flight.
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(4, 4, 6),
    new THREE.MeshStandardMaterial({ color: 0xff5a00, emissive: 0xff4400, emissiveIntensity: 0.8, roughness: 0.6 }),
  );
  mesh.position.copy(fromPos);
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(0.7, 8, 6),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  dot.position.set(0, 2.4, 0);
  mesh.add(dot);
  scene.add(mesh);
  // A dropped charge keeps the plane's forward speed (it arcs toward the
  // ring instead of dropping vertically through the frame).
  const hvel = state && state.vel
    ? { x: state.vel.x * 0.9, z: state.vel.z * 0.9 }
    : { x: 0, z: 0 };
  chargeMeshes.push({ mesh, vel: 0, dot, trail: [], trailTimer: 0, age: 0, hvel });
}

function spawnAvalancheBurst(atPos) {
  // Seeded from the burst position: same seed + same slope = same burst.
  const rng = createSeededRandom(
    (SEED * 31 + Math.floor(atPos.x) * 7 + Math.floor(atPos.z) * 13 + Math.floor(atPos.y)) >>> 0,
  );
  const group = new THREE.Group();
  const groundY = terrain.heightAt(atPos.x, atPos.z);
  // Down-slope direction from the terrain gradient (chunks tumble downhill).
  const gx = (terrain.heightAt(atPos.x + 5, atPos.z) - terrain.heightAt(atPos.x - 5, atPos.z)) / 10;
  const gz = (terrain.heightAt(atPos.x, atPos.z + 5) - terrain.heightAt(atPos.x, atPos.z - 5)) / 10;
  const glen = Math.hypot(gx, gz) || 1;
  const downX = -gx / glen;
  const downZ = -gz / glen;
  const chunks = [];
  const chunkMats = [
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true }),
    new THREE.MeshStandardMaterial({ color: 0xd8e8f4, roughness: 1, flatShading: true }),
    new THREE.MeshStandardMaterial({ color: 0xb8d0e8, roughness: 1, flatShading: true }),
  ];
  for (let i = 0; i < 24; i++) {
    const s = 1.5 + rng.next() * 2.5;
    const chunk = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.6, s), chunkMats[i % 3]);
    chunk.position.set(
      (rng.next() - 0.5) * 36,
      rng.next() * 5,
      (rng.next() - 0.5) * 36,
    );
    chunk.rotation.set(rng.next() * Math.PI, rng.next() * Math.PI, rng.next() * Math.PI);
    group.add(chunk);
    chunks.push({
      mesh: chunk,
      s0: s,
      vel: {
        x: downX * rng.range(4, 14) + (rng.next() - 0.5) * 6,
        y: rng.range(1, 5),
        z: downZ * rng.range(4, 14) + (rng.next() - 0.5) * 6,
      },
      rot: { x: rng.range(-3, 3), y: rng.range(-3, 3), z: rng.range(-3, 3) },
    });
  }
  // Dust puff: 3 large flattened pale-blue spheres, opacity fading 0.7 -> 0.
  const dust = [];
  const dustMat = new THREE.MeshBasicMaterial({
    color: 0xcfe0f0, transparent: true, opacity: 0.7, depthWrite: false,
  });
  for (let i = 0; i < 3; i++) {
    const puff = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 7), dustMat.clone());
    const ps = rng.range(9, 15);
    puff.scale.set(ps, ps * 0.28, ps);
    puff.position.set((rng.next() - 0.5) * 24, rng.range(2, 5), (rng.next() - 0.5) * 24);
    group.add(puff);
    dust.push(puff);
  }
  // Dark fracture scar: a strip torn open on the slope where the snow broke.
  const scar = new THREE.Mesh(
    new THREE.BoxGeometry(34, 0.5, 9),
    new THREE.MeshStandardMaterial({ color: 0x2a3a4a, roughness: 1, flatShading: true }),
  );
  scar.position.set(downX * 12, 0.6, downZ * 12);
  scar.rotation.y = Math.atan2(downX, downZ);
  group.add(scar);
  group.position.set(atPos.x, groundY + 1, atPos.z);
  scene.add(group);
  burstParticles.push({ mesh: group, life: 0, chunks, dust });
}

function updateVisualEffects(dt) {
  for (let i = chargeMeshes.length - 1; i >= 0; i--) {
    const c = chargeMeshes[i];
    c.age += dt;
    c.vel += 9.81 * dt;
    c.mesh.position.y -= c.vel * dt;
    c.mesh.position.x += (c.hvel ? c.hvel.x : 0) * dt;
    c.mesh.position.z += (c.hvel ? c.hvel.z : 0) * dt;
    // Blink the beacon dot (~4 Hz) and leave a short white smoke trail.
    c.dot.visible = Math.floor(c.age * 8) % 2 === 0;
    c.trailTimer += dt;
    if (c.trailTimer > 0.12) {
      c.trailTimer = 0;
      const puff = new THREE.Mesh(
        new THREE.SphereGeometry(1.6, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }),
      );
      puff.position.copy(c.mesh.position);
      scene.add(puff);
      c.trail.push({ mesh: puff, life: 0 });
    }
    for (let j = c.trail.length - 1; j >= 0; j--) {
      const p = c.trail[j];
      p.life += dt;
      p.mesh.material.opacity = Math.max(0, 0.55 - p.life * 0.8);
      p.mesh.scale.setScalar(Math.max(0.1, 1 - p.life * 0.5));
      if (p.life > 0.7) { scene.remove(p.mesh); p.mesh.material.dispose(); c.trail.splice(j, 1); }
    }
    if (c.mesh.position.y <= terrain.heightAt(c.mesh.position.x, c.mesh.position.z) + 1) {
      spawnAvalancheBurst(c.mesh.position);
      for (const p of c.trail) { scene.remove(p.mesh); p.mesh.material.dispose(); }
      scene.remove(c.mesh);
      chargeMeshes.splice(i, 1);
    }
  }
  for (let i = burstParticles.length - 1; i >= 0; i--) {
    const b = burstParticles[i];
    b.life += dt;
    // Chunks tumble down-slope with gravity and spin, shrinking as they
    // settle — never a uniform scale-up of the whole burst.
    for (const ch of b.chunks) {
      ch.vel.y -= 9.81 * 0.55 * dt;
      ch.mesh.position.x += ch.vel.x * dt;
      ch.mesh.position.y = Math.max(0.4, ch.mesh.position.y + ch.vel.y * dt);
      ch.mesh.position.z += ch.vel.z * dt;
      ch.mesh.rotation.x += ch.rot.x * dt;
      ch.mesh.rotation.y += ch.rot.y * dt;
      ch.mesh.rotation.z += ch.rot.z * dt;
      const shrink = Math.max(0.25, 1 - b.life * 0.16);
      ch.mesh.scale.setScalar(shrink);
      if (ch.mesh.position.y <= 0.4) { ch.vel.y = Math.abs(ch.vel.y) * 0.25; ch.vel.x *= 0.96; ch.vel.z *= 0.96; }
    }
    for (const puff of b.dust) {
      puff.material.opacity = Math.max(0, 0.7 * (1 - b.life / 4));
      puff.scale.x *= 1 + 0.25 * dt;
      puff.scale.z *= 1 + 0.25 * dt;
    }
    if (b.life > 4) { scene.remove(b.mesh); burstParticles.splice(i, 1); }
  }
}

// ---------- HUD mission info ----------
function currentObjectiveTarget() {
  if (!runner) return null;
  // In ?shot= mode the HUD must point at the ring actually staged in the
  // frame, not the first unpassed ring (cover staged rings[1] ~300 m away
  // while the HUD said 862 m to rings[0]).
  if (SHOT === 'cover' && runner.rings[1]) return { pos: runner.rings[1].pos, label: 'Ring' };
  if (SHOT === 'whiteout' && runner.rings[1]) return { pos: runner.rings[1].pos, label: 'Ring' };
  if (SHOT === 'landing') return { pos: { x: layout.runway.center.x, y: layout.runway.elevation + 10, z: layout.runway.center.z }, label: 'Runway' };
  const nextRing = runner.rings.find((r) => !r.passed);
  if (nextRing) return { pos: nextRing.pos, label: 'Ring' };
  // Glacier landing is checked before the home-runway landing: at spawn
  // the glacier objective is the active one, the runway point is under
  // the plane and used to read "Take off — 10 m, arrow 176°".
  const glacierObj = runner.objectives.find((o) => o.id === 'land-glacier' && !o.done);
  if (glacierObj) return { pos: { x: layout.glacierStrip.center.x, y: layout.glacierStrip.elevation + 10, z: layout.glacierStrip.center.z }, label: 'Glacier strip' };
  const landObj = runner.objectives.find((o) => o.id === 'land' && !o.done);
  if (landObj) return { pos: { x: layout.runway.center.x, y: layout.runway.elevation + 10, z: layout.runway.center.z }, label: 'Runway' };
  return { pos: { x: layout.runway.center.x, y: layout.runway.elevation + 10, z: layout.runway.center.z }, label: 'Runway' };
}

function missionHudInfo() {
  if (!runner || !state) return { name: '', objectiveText: '', objectiveBearingDeg: 0, objectiveDistanceM: 0, chargesLeft: 0, timeLeft: 0, state: 'idle' };
  const s = missionStatus(runner);
  const nextObj = runner.objectives.find((o) => !o.done);
  const target = currentObjectiveTarget();
  let bearing = 0, distance = 0;
  if (target) {
    bearing = wrapAngle(headingToTarget(state.pos, target.pos) - state.heading) * 180 / Math.PI;
    distance = distance3(state.pos, target.pos);
  }
  return {
    name: runner.missionName,
    objectiveText: nextObj ? nextObj.text : (s.status === 'won' ? 'Mission complete' : 'Mission failed'),
    objectiveBearingDeg: bearing,
    objectiveDistanceM: distance,
    chargesLeft: runner.chargesLeft,
    timeLeft: Math.max(0, 1200 - runner.elapsed),
    airtime: runner.airtime || 0,
    state: s.status === 'active' ? 'flying' : s.status,
  };
}

// ---------- Debrief ----------
function showDebriefIfEnded() {
  if (!runner || debriefShown) return;
  const s = missionStatus(runner);
  if (s.status === 'active') return;
  debriefShown = true;
  const d = missionDebrief(runner);
  const won = s.status === 'won';
  let whatWentWrong = '';
  if (!won) {
    // The runner's fail reason is already distinct per cause (terrain
    // strike / stall / hard landing / ...); do not overwrite it with a
    // generic "aircraft was lost" line.
    whatWentWrong = s.failReason || missionDef.failText;
    if (!state.crashed && (state.fuelKg || 0) <= 0) whatWentWrong += ' Fuel ran out — watch the gauge and throttle back on the cruise.';
    else if (!state.crashed && (state.iceKg || 0) > 10) whatWentWrong += ' Heavy icing raised the stall speed — descend to warmer air or hold G to de-ice.';
  }
  menus.showDebrief({
    success: won,
    missionName: d.missionName,
    score: d.score,
    grade: state.crashed ? 'CRASH' : (d.landingGrade || (won ? 'A' : '—')),
    sinkRate: Math.abs(state.touchdownSinkRate || 0),
    centrelineOffsetM: state.touchdownCentrelineErrorM,
    bankDeg: state.touchdownBankDeg,
    flightTimeS: d.elapsed,
    fuelRemainingKg: state.fuelKg,
    events: d.events.slice(-8).map((e) => `${Math.floor(e.t / 60)}:${String(Math.floor(e.t % 60)).padStart(2, '0')} — ${e.text}`),
    whatWentWrong: whatWentWrong || undefined,
    debriefNote: won ? missionDef.winText : undefined,
  });
}

// ---------- Fixed-step simulation ----------
const STEP = 1 / 60;
let accumulator = 0;
let lastTime = performance.now();

function simulateStep(dt) {
  if (!state || !runner) return;
  input.update(dt);
  const axes = input.axes;

  if (input.consumeAction('view')) cameraMode = cameraMode === 'chase' ? 'cockpit' : 'chase';
  if (input.consumeAction('pause')) {
    paused = !paused;
    if (paused) menus.showPause(); else menus.hide();
  }
  if (input.consumeAction('restart')) startMission(missionDef.id);
  if (input.consumeAction('mute')) { audio.setMuted(!audio.muted); hud.setMuted(audio.muted); }
  if (input.consumeAction('help')) menus.showTutorial();
  if (input.consumeAction('flaps')) { flapsOn = !flapsOn; assistFlaps = false; }
  if (input.consumeAction('drop')) {
    const result = dropCharge(runner, state);
    if (result.dropped === false) {
      // No charge spent (no target ring near): nothing falls, nothing animates.
      hud.showMessage(result.reason === 'no charges left' ? 'No charges left.' : (result.reason || 'No target ring below — charge kept.'), 3);
    } else {
      spawnChargeVisual(new THREE.Vector3(state.pos.x, state.pos.y - 2, state.pos.z));
      audio.playChargeDrop();
      if (result.ok) {
        hud.showMessage('Charge on target — slope breaking loose!', 4);
        audio.playRadioBlip();
      } else {
        hud.showMessage(result.reason === 'no charges left' ? 'No charges left.' : 'Charge missed the ring.', 3);
      }
    }
  }

  // Assist: gentle auto-level is inside the input module; throttle lives on axes.
  // Assist also rotates for takeoff by itself once past rotation speed.
  // In the air it holds a LEVEL-FLIGHT TRIM, not a fixed nose-up angle:
  // the pitch that balances lift and weight at the current speed
  // (lift ~ q*S*Cl, Cl ~ 0.25 + 5.2*AoA, weight/(0.5*rho*S) ~ 1068 for
  // ~1100 kg). At 45 m/s cruise that is ~0.12 input (~0.05 rad); it falls
  // as speed rises, so hands-off cruise holds altitude instead of climbing
  // forever on a fixed 0.22 trim. Pushing the stick forward still descends.
  let pitchIn = axes.pitch;
  if (input.assist && state.onGround && state.airspeed > 27) {
    pitchIn = Math.max(pitchIn, 0.35);
    // STOL takeoff: assist drops the flaps for the roll so the wing lifts
    // at rotation speed instead of needing ~35 m/s. Retracted automatically
    // once safely climbing (see the airborne branch below); the pilot can
    // still toggle F by hand.
    flapsOn = true;
    assistFlaps = true;
  } else if (input.assist && !state.onGround && axes.pitch > -0.05) {
    // Climb-out first: below 50 m AGL the assist holds a climbing pitch
    // (target ~0.18 rad), NOT the level-flight trim. The level trim alone
    // left the plane porpoising at 1–2 m after liftoff — lift ≈ weight,
    // so it sank back, bled 8% per touchdown, rolled off the end of the
    // runway up the valley slope, and could never re-accelerate (found by
    // the post-fix browser playtest: liftoff at 33 m/s, then 41→27 m/s
    // and a slow decay to 19 m/s on the ground at full throttle).
    // Above 50 m it blends to the level-flight trim as before.
    if ((state.altitudeAGL || 0) < 50) {
      // Steeper than the first climb-out (0.4): at 0.4 the climb gradient
      // was ~15% while the valley floor past the runway rises ~20%, so the
      // plane climbed in MSL but still sank into the slope and
      // machine-gunned touchdowns. 0.5 + takeoff flaps outclimbs it.
      pitchIn = Math.max(pitchIn, 0.5);
    } else {
      // Retract only flaps the assist deployed: a pilot who pressed F for
      // a landing approach above 50 m must not have them snatched away.
      if (assistFlaps) { flapsOn = false; assistFlaps = false; }
      const v = Math.max(15, state.airspeed);
      const clNeeded = 1068 / (v * v);
      const trimAoA = clamp(((clNeeded - 0.25 - 0.35 * (flapsOn ? 1 : 0)) / 5.2), 0, 0.26);
      pitchIn = Math.max(pitchIn, trimAoA / 0.45);
    }
  }
  // Ground height: the terrain under the glacier strip is unflattened
  // (±9 m bumps), while the strip mesh is a flat sloped box — so on the
  // strip footprint the physics ground is the STRIP PLANE, not the bumps.
  let groundH = terrain.heightAt(state.pos.x, state.pos.z);
  let slopeX = (terrain.heightAt(state.pos.x + 5, state.pos.z) - terrain.heightAt(state.pos.x - 5, state.pos.z)) / 10;
  let slopeZ = (terrain.heightAt(state.pos.x, state.pos.z + 5) - terrain.heightAt(state.pos.x, state.pos.z - 5)) / 10;
  const gs = layout.glacierStrip;
  if (Math.abs(state.pos.x - gs.center.x) <= gs.width / 2 + 4 && Math.abs(state.pos.z - gs.center.z) <= gs.length / 2 + 10) {
    const stripH = gs.elevation + (gs.center.z - state.pos.z) * Math.tan(gs.slope || 0);
    // The strip plane floats ~8 m above the valley floor here, so it is
    // only the ground when approached from above: a plane flying UNDER the
    // strip (below stripH - 1) is over the terrain, not inside the strip,
    // and must not hit a 4+ m ground step as a false terrain strike.
    if (state.pos.y >= stripH - 1) {
      groundH = Math.max(groundH, stripH);
      slopeX = 0;
      slopeZ = -Math.tan(gs.slope || 0);
    }
  }
  const weather = missionDef.setup.weather;
  // Lapse rate: air cools ~6.5°C per km of altitude above the runway, so
  // descending really does take the aircraft into warmer air (icing grows
  // slower low down). The base temperature is the runway-level value.
  const baseTempC = weather === 'storm' || weather === 'whiteout' ? -8 : weather === 'cloud' ? -3 : 2;
  const env = {
    wind: WEATHER_WIND[weather] || WEATHER_WIND.clear,
    airDensity: 1.225,
    gravity: 9.81,
    groundHeight: groundH,
    terrainSlopeX: slopeX,
    terrainSlopeZ: slopeZ,
    inCloud: weather === 'cloud' || weather === 'storm' || weather === 'whiteout',
    temperatureC: baseTempC - 6.5 * Math.max(0, state.pos.y - layout.runway.elevation) / 1000,
    storm: weather === 'storm' || weather === 'whiteout',
  };

  // Centreline error for the landing judge: PERPENDICULAR distance to the
  // nearest strip's centreline in XZ, not |x - centre.x| — the old version
  // ignored Z, so a landing 800 m past the threshold still scored 0 m
  // off centreline. Outside a strip's length the error grows past its end.
  function stripCentreline(strip, pos) {
    const h = strip.heading || 0;
    const fx = -Math.sin(h), fz = -Math.cos(h);
    const px = -Math.cos(h), pz = Math.sin(h);
    const dx = pos.x - strip.center.x, dz = pos.z - strip.center.z;
    return { perp: Math.abs(dx * px + dz * pz), along: dx * fx + dz * fz };
  }
  const rLine = stripCentreline(layout.runway, state.pos);
  const gLine = stripCentreline(layout.glacierStrip, state.pos);
  const onRunway = Math.abs(rLine.along) <= layout.runway.length / 2;
  const onGlacierStrip = Math.abs(gLine.along) <= layout.glacierStrip.length / 2;
  if (onGlacierStrip && (!onRunway || gLine.perp < rLine.perp)) state.touchdownCentrelineErrorM = gLine.perp;
  else if (onRunway) state.touchdownCentrelineErrorM = rLine.perp;
  else state.touchdownCentrelineErrorM = rLine.perp + Math.max(0, Math.abs(rLine.along) - layout.runway.length / 2);

  state.deicing = deicingHeld;
  stepAerodynamics(state, {
    pitch: pitchIn, roll: axes.roll, yaw: axes.yaw,
    throttle: axes.throttle, flaps: flapsOn ? 1 : 0,
  }, env, dt);

  // Brakes: extra ski friction while held on the ground.
  if (brakesHeld && state.onGround) {
    state.vel.x *= (1 - 1.2 * dt);
    state.vel.z *= (1 - 1.2 * dt);
  }

  burnFuel(state, dt);
  accumulateIce(state, env, dt);
  if (deicingHeld) applyDeice(state, dt);

  // Storm turbulence wears the airframe a little.
  if (env.storm && !state.onGround && state.altitudeAGL > 30) {
    applyTurbulenceDamage(state, dt, 0.02);
  }

  // Refuel at the hut strip: stopped on the ground, throttle idle.
  const hutD = Math.hypot(state.pos.x - layout.hutStrip.center.x, state.pos.z - layout.hutStrip.center.z);
  if (state.onGround && hutD < 110 && axes.throttle < 0.05) {
    if (refuelAtHut(state, dt)) hud.showMessage(`Refuelling… ${Math.round(fuelRemainingPercent(state))}%`, 1);
  }

  // Ring visuals follow the runner's passed flags.
  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const passed = runner.rings[i] && runner.rings[i].passed;
    if (passed && !r.passed) {
      r.passed = true;
      r.mat.color.setHex(0x2aff66);
      r.mat.emissive.setHex(0x00aa33);
      audio.playRadioBlip();
      hud.showMessage(`Ring ${i + 1} passed.`, 2);
    }
  }

  updateMission(runner, state, dt);
  syncRingVisuals(); // a pass may have spawned the next Free Patrol ring

  if (state.crashed && !crashSoundPlayed) {
    crashSoundPlayed = true;
    audio.playCrash();
    hud.setWarning('CRASHED');
  }
  if (state.stalled) {
    if (!stallHornOn) { stallHornOn = true; hud.setWarning('STALL — NOSE DOWN, FULL THROTTLE'); }
    if (performance.now() - lastStallHornAt > 900) { lastStallHornAt = performance.now(); audio.playStallHorn(); }
  }
  if (!state.stalled && stallHornOn) { stallHornOn = false; hud.setWarning(''); }
  if (!state.crashed && (state.fuelKg || 0) < 15 && (state.fuelKg || 0) > 0) hud.setWarning('LOW FUEL');
  if (!state.crashed && (state.iceKg || 0) > 12) hud.setWarning('ICING — HOLD G TO DE-ICE');

  // Derived readouts the HUD and panel expect.
  state.altitude = state.pos.y;
  state.rpm = Math.round(400 + state.throttle * 2200 * (1 - (state.damage.engine || 0) * 0.5));
  state.rangeKm = estimateRangeKm(state);

  if (runner.landingGrade && lastLandingGrade !== runner.landingGrade) {
    lastLandingGrade = runner.landingGrade;
    if (state.landed) audio.playTouchdown(state.touchdownSinkRate);
  }
  showDebriefIfEnded();
}

function renderFrame(dt) {
  if (!state) return;
  // Shot freeze: once a ?shot= preset has settled, every animated visual
  // runs on dt = 0 (prop spin, clouds, snow, avalanche, beacon pulse) so
  // the captured frame is a deterministic function of the seeded preset,
  // not of wall-clock time between the freeze and the screenshot. Live
  // play is unaffected (shotFrozen is only true in ?shot= mode). The
  // beacon/approach-light phase uses the frozen mission clock, not
  // performance.now(), for the same reason.
  const vdt = shotFrozen ? 0 : dt;
  syncPlaneTransform();
  updateAircraftVisual(plane, state, vdt);
  // In cockpit view the propeller blades sit ~1 m from the eye and read as
  // a black slab across the frame; hide the blades there but keep the hub
  // (spinner) visible, so the nose still reads as an aircraft. In chase
  // view the whole propeller spins as normal.
  if (plane.userData.propeller) {
    plane.userData.propeller.visible = true;
    const bladesHidden = cameraMode === 'cockpit';
    for (const b of plane.userData.propBlades || []) b.visible = !bladesHidden;
    // The translucent prop disc spans the cockpit frame as a pale circle;
    // hide it in cockpit view too (blades alone were hidden before). The
    // cockpit gets the blur annulus + tip arcs instead (propBlur).
    if (plane.userData.propDisc) plane.userData.propDisc.visible = !bladesHidden;
    if (plane.userData.propBlur) plane.userData.propBlur.visible = bladesHidden;
  }
  // Shadow frustum follows the plane in live play, not just in presets.
  if (sky.recenterSunOn) sky.recenterSunOn(state.pos.x, state.pos.y, state.pos.z);
  chaseCamera.update(plane, state, cameraMode, vdt);
  layout.update(vdt, shotFrozen ? (runner ? runner.elapsed : 0) : performance.now() / 1000);
  sky.update(vdt);
  updateVisualEffects(vdt);
  panel.update(state);
  hud.update(state, missionHudInfo());
  audio.update(state, dt);
  renderer.render(scene, camera);
}

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.25);
  lastTime = now;
  updateAdaptiveQuality(dt * 1000, now);
  // Pause/mute must be consumable while paused: simulateStep never runs
  // then, so a P pressed while paused used to be buffered forever and
  // instantly re-pause the next mission.
  if (started && paused) {
    if (input.consumeAction('pause')) { paused = false; menus.hide(); input.clearBufferedActions(); }
    if (input.consumeAction('mute')) { audio.setMuted(!audio.muted); hud.setMuted(audio.muted); }
  }
  if (started && !paused && !shotFrozen) {
    accumulator += dt;
    let steps = 0;
    while (accumulator >= STEP && steps < 5) {
      simulateStep(STEP);
      accumulator -= STEP;
      steps += 1;
    }
    if (steps === 5) accumulator = 0;
  }
  if (state) renderFrame(Math.min(dt, 0.05));
  frameCount += 1;
  if (SHOT && frameCount === 40) window.__seracShotReady = true;
  requestAnimationFrame(frame);
}

// ---------- Screenshot presets (?shot=cover|landing|release|whiteout) ----------
function applyShotPreset() {
  const presets = {
    cover: { mission: 'first-light', mode: 'chase' },
    landing: { mission: 'first-light', mode: 'cockpit' },
    release: { mission: 'controlled-release', mode: 'chase3q' },
    whiteout: { mission: 'whiteout-return', mode: 'chase' },
  };
  const preset = presets[SHOT];
  if (!preset) return;
  startMission(preset.mission);
  // Assist trim would override the staged pitch (e.g. it forced the
  // landing preset to climb at +1.8 m/s); shots stage a frozen frame, so
  // assist is off for every preset.
  input.setAssist(false);
  cameraMode = preset.mode;
  const g = terrain.glacierCenter;
  if (SHOT === 'cover') {
    const ring = rings[1] ? rings[1].pos : { x: g.x, y: 100, z: -350 };
    // Plane offset laterally ~55 m and vertically ~20 m from the ring axis,
    // heading ~10° off the ring centre: the torus sits clearly ahead and to
    // one side with sky/terrain visible through it — never a halo wrapped
    // around the fuselage (dead-centre on the camera axis did exactly that).
    state.pos.x = ring.x + 55; state.pos.y = ring.y + 20; state.pos.z = ring.z + 300;
    state.heading = headingToTarget(state.pos, ring) + 0.18;
    state.pitch = -0.04; state.roll = 0.35; state.throttle = 0.72;
    state.onGround = false;
    const fwd = { x: -Math.sin(state.heading), z: -Math.cos(state.heading) };
    state.vel.x = fwd.x * 46; state.vel.z = fwd.z * 46;
    input.axes.throttle = 0.72;
    sky.setWeatherMode('golden');
  } else if (SHOT === 'landing') {
    const e = layout.runway.elevation;
    state.pos.x = 8; state.pos.y = terrain.heightAt(8, 420) + 26; state.pos.z = 420;
    state.heading = 0; state.pitch = -0.05; state.roll = 0.02; state.throttle = 0.38;
    state.onGround = false; flapsOn = true;
    state.vel.x = 0; state.vel.y = -2.5; state.vel.z = -40;
    state.fuelKg = 90;
    input.axes.throttle = 0.38;
    sky.setWeatherMode('dusk');
  } else if (SHOT === 'release') {
    const ring = rings[0] ? rings[0].pos : { x: g.x, y: 60, z: -1050 };
    // Same off-axis staging as the cover (~50 m lateral, ~28 m vertical,
    // heading ~10° off centre) so the ring sits ahead and to one side;
    // chase3q camera shows the plane in 3/4 with the ring beyond it.
    state.pos.x = ring.x + 50; state.pos.y = ring.y + 28; state.pos.z = ring.z + 150;
    state.heading = headingToTarget(state.pos, ring) + 0.17;
    state.pitch = -0.05; state.roll = 0.12; state.throttle = 0.62;
    state.onGround = false;
    const fwd = { x: -Math.sin(state.heading), z: -Math.cos(state.heading) };
    state.vel.x = fwd.x * 44; state.vel.z = fwd.z * 44;
    input.axes.throttle = 0.62;
    // Charge already falling between camera and ring (~40 m ahead of the
    // plane) and a slope breaking loose below the ring.
    spawnChargeVisual(new THREE.Vector3(
      state.pos.x + fwd.x * 40, state.pos.y - 2, state.pos.z + fwd.z * 40,
    ));
    spawnAvalancheBurst(new THREE.Vector3(ring.x, terrain.heightAt(ring.x, ring.z) + 2, ring.z));
    sky.setWeatherMode('golden');
  } else if (SHOT === 'whiteout') {
    const e = layout.runway.elevation;
    // Staged low on the approach slope, close: ring[1] ~150 m ahead and
    // ~25 m below, south beacon ~200 m, threshold ~240 m — all inside
    // the 30° half-FOV. (The old staging sat 78 m AGL over ground 150 m
    // above the ring, so ring + runway were ~60° below the camera axis.)
    // Off-axis like the cover (~95 m lateral, heading ~20° off centre)
    // so the ring sits ahead and to one side, not a halo around the
    // fuselage: at 0.18 rad the ring centre sat only ~21 m off the camera
    // axis at 120 m — inside its own 26 m radius — so its lower-left arc
    // crossed the right wingtip. At 0.34 rad + 8 m higher the ring clears
    // the wing entirely.
    state.pos.x = 95; state.pos.y = terrain.heightAt(95, 600) + 26; state.pos.z = 600;
    state.heading = headingToTarget(state.pos, { x: 0, y: e + 40, z: 480 }) + 0.34;
    state.pitch = -0.03; state.roll = -0.06; state.throttle = 0.55;
    state.onGround = false;
    state.iceKg = 14; state.fuelKg = 16;
    const fwd = { x: -Math.sin(state.heading), z: -Math.cos(state.heading) };
    state.vel.x = fwd.x * 40; state.vel.z = fwd.z * 40;
    input.axes.throttle = 0.55;
    sky.setWeatherMode('storm');
    if (sky.recenterSnow) sky.recenterSnow(state.pos.x, state.pos.y, state.pos.z);
  }
  // Recentre the sun rig on the plane so the shadow frustum follows it.
  if (sky.recenterSunOn) sky.recenterSunOn(state.pos.x, state.pos.y, state.pos.z);
  syncPlaneTransform();
  // Settle the sim briefly, then freeze the frame so the screenshot is stable.
  for (let i = 0; i < 45; i++) simulateStep(STEP);
  // The settle steps run with a centred stick (assist off, no keys), so
  // the staged pitch/roll decay to 0 and the plane sinks ~1.7 m/s — the
  // cover/release frames read DESCEND while the aircraft looks level.
  // Re-assert the staged attitude and a level flight path AFTER the
  // settle: the frozen frame is a photograph, and attitude + V/S now
  // agree (pitch +0.04 rad is the level-flight AoA at ~47 m/s; the cover
  // keeps its 0.35 rad bank). Landing/whiteout keep their real descent.
  if (SHOT === 'cover') {
    state.pitch = 0.04; state.roll = 0.35;
    state.vel.y = 0; state.verticalSpeed = 0;
  } else if (SHOT === 'release') {
    state.pitch = 0.03; state.roll = 0.12;
    state.vel.y = 0; state.verticalSpeed = 0;
  }
  // Advance the visual effects by a fixed 2.0 s (120 fixed steps) so the
  // release charge is mid-flight and the avalanche burst is mid-burst at
  // the freeze — the same evolution the old wall-clock frames produced,
  // but deterministic. Without this the charge froze at its spawn point,
  // 40 m ahead of the plane, and filled the release frame as a giant
  // orange box. (renderFrame runs effects on dt = 0 once frozen.)
  for (let i = 0; i < 120; i++) updateVisualEffects(1 / 60);
  shotFrozen = true;
  state.altitude = state.pos.y;
  state.rpm = Math.round(400 + state.throttle * 2200);
  renderFrame(0.016);
}

// ---------- Boot ----------
if (SHOT) {
  applyShotPreset();
} else {
  // Title screen first; the world idles behind it with the plane parked.
  startMission('first-light');
  started = false; // wait on the title screen until the player picks a mission
  state.onGround = true;
  state.pos.y = terrain.heightAt(state.pos.x, state.pos.z);
  syncPlaneTransform();
  menus.showTitle();
}
window.__serac = {
  get state() { return state; },
  get runner() { return runner; },
  get mission() { return missionDef; },
  get rings() { return rings; }, // ring meshes (mesh.visible / scale / mat.opacity)
  get quality() { return { tier: QUALITY_TIERS[qualityTier].name, frameMs: Math.round(qualityFrameMsEma * 10) / 10, shadow: sky.sun.shadow.mapSize.x, cloudsVisible: sky.clouds.filter((c) => c.visible).length, pines: pineMeshes.reduce((n, p) => n + p.mesh.count, 0) }; },
  startMission,
};
window.__seracShotReady = false;
document.getElementById('status').textContent = 'Serac Patrol ready.';
requestAnimationFrame(frame);
