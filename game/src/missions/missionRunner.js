// Serac Patrol — mission runner. Plain logic, no DOM, no three.js.
// Deterministic: all randomness comes from the seeded rng passed in
// (procedural-gen skill: own the randomness, one seeded stream per system).
// Restart = create a new runner. Win/fail is reachable in every mission.
import { judgeLanding, gradeToScore } from '../flight/landingJudge.js';

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

// Small deterministic PRNG (mulberry32) used only when the caller passes a
// numeric seed or nothing at all; a function rng is used as-is.
function toRng(rng) {
  if (typeof rng === 'function') return rng;
  let s = typeof rng === 'number' ? rng >>> 0 : 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function distXZ(a, b) {
  const dx = (a.x || 0) - (b.x || 0);
  const dz = (a.z || 0) - (b.z || 0);
  return Math.sqrt(dx * dx + dz * dz);
}

const INCIDENTS = [
  { type: 'gust', text: 'Sudden valley gust.' },
  { type: 'icing', text: 'Icing burst in cloud.' },
  { type: 'engine-rough', text: 'Engine running rough.' },
  { type: 'turbulence', text: 'Turbulence over the ridge.' },
];

export function createMissionRunner(missionDef, worldRefs = {}, rng) {
  const def = missionDef;
  const refs = worldRefs || {};
  const rings = Array.isArray(refs.rings) ? refs.rings : [];
  // Free Patrol only: rings appear one at a time as you fly (the brief:
  // "survey rings appear as you fly"). The first ring is present at
  // mission start; the next is activated only when the current one is
  // passed (spawnNextRing, below). Every other mission has all of its
  // rings active from the start, so its logic is unchanged.
  const progressiveRings = def.id === 'free-patrol' && def.progressiveRings === true;
  // Fresh ring state per runner (do not mutate the caller's defs).
  // normal: the ring plane's normal — rings are vertical tori facing +/-Z
  // in the game, so the default normal is +Z; a pass must go through the
  // hole, not past the torus.
  // active: only the active ring can be passed. In a progressive mission
  // the inactive rings are not yet in the world: flying through where one
  // will appear does not count, and the HUD target (first unpassed ring)
  // is always the active one.
  // spawnedAt: runner.elapsed (s) when the ring appeared; 0 for the ring
  // present at mission start. The render side derives the spawn-in
  // fade/scale from ringSpawnProgress() — no rng, fully deterministic.
  const ringState = rings.map((r, i) => ({
    pos: { x: r.pos.x, y: r.pos.y, z: r.pos.z },
    radius: r.radius || 25,
    normal: r.normal || { x: 0, y: 0, z: 1 },
    passed: false,
    active: !progressiveRings || i === 0,
    spawnedAt: 0,
  }));
  return {
    missionId: def.id,
    missionName: def.name,
    status: 'active', // 'active' | 'won' | 'failed'
    failReason: null,
    elapsed: 0,
    airtime: 0,
    ringsPassed: 0,
    rings: ringState,
    progressiveRings,
    // Spawn cue for the render side: { ringIndex, t } of the most recent
    // ring appearance (null until the first spawn after mission start).
    // The HUD/objective cue is the event logged with it (see
    // spawnNextRing); the visible effect is ringSpawnProgress(), which the
    // render side uses to fade/scale the new ring in.
    lastRingSpawn: null,
    runway: refs.runway || null,
    glacierStrip: refs.glacierStrip || null,
    hutStrip: refs.hutStrip || null,
    chargesLeft: typeof def.setup.charges === 'number' ? def.setup.charges : 0,
    chargesTotal: typeof def.setup.charges === 'number' ? def.setup.charges : 0,
    objectives: def.objectives.map((o) => ({ ...o, done: false })),
    events: [],
    incidents: [],
    activeIncident: null,
    landingGrade: null,
    landingScore: 0,
    score: 0,
    pickupDone: false,
    _rng: toRng(rng),
    _incidentTimer: 25, // first free-patrol incident after ~25 s
    _wasAirborne: false,
    _wasLanded: false,
    _stopTimer: 0, // time spent stopped on the glacier strip
    _spawnPos: (refs.spawn && { x: refs.spawn.x || 0, z: refs.spawn.z || 0 }) ||
      (def.setup.spawn && { x: def.setup.spawn.x || 0, z: def.setup.spawn.z || 0 }) ||
      { x: 0, z: 0 },
    _timeLimitS: 1200, // 20 min: guarantees fail is reachable in every mission
  };
}

function logEvent(runner, text) {
  runner.events.push({ t: runner.elapsed, text });
}

function completeObjective(runner, id) {
  const obj = runner.objectives.find((o) => o.id === id);
  if (obj && !obj.done) {
    obj.done = true;
    logEvent(runner, `Objective complete: ${obj.text}`);
    return true;
  }
  return false;
}

function allObjectivesDone(runner) {
  return runner.objectives.every((o) => o.done);
}

function finishWin(runner, state) {
  if (runner.status !== 'active') return;
  runner.status = 'won';
  const timeBonus = Math.max(0, Math.round(300 - runner.elapsed * 0.25));
  runner.score =
    500 + runner.landingScore + timeBonus + runner.ringsPassed * 25;
  logEvent(runner, `Mission complete. Score ${runner.score}.`);
}

function finishFail(runner, reason) {
  if (runner.status !== 'active') return;
  runner.status = 'failed';
  runner.failReason = reason;
  logEvent(runner, `Mission failed: ${reason}`);
}

function ringsRequired(runner) {
  // Free patrol needs 4 rings; every other rings objective needs all of them.
  if (runner.missionId === 'free-patrol') return 4;
  return Math.max(1, runner.rings.length);
}

function checkRings(runner) {
  // Rings are checked by the caller-visible state in updateMission; this
  // helper only marks the rings objective when enough have been passed.
  const needed = ringsRequired(runner);
  if (runner.ringsPassed >= needed) completeObjective(runner, 'rings');
  if (runner.missionId === 'whiteout-return' && runner.ringsPassed >= needed) {
    completeObjective(runner, 'beacons');
  }
}

// Free Patrol only: activate the next ring after the current one is
// passed. Cheap and deterministic — fixed index order, no rng (so the
// incident stream is untouched), timestamped on runner.elapsed. The
// event log entry is the HUD/objective cue ("New survey ring ahead");
// the visible cue is ringSpawnProgress(), which the render side uses to
// fade/scale the new ring in over RING_SPAWN_IN_S.
function spawnNextRing(runner) {
  if (!runner.progressiveRings) return;
  const next = runner.rings.find((r) => !r.passed && r.active === false);
  if (!next) return;
  next.active = true;
  next.spawnedAt = runner.elapsed;
  const index = runner.rings.indexOf(next);
  runner.lastRingSpawn = { ringIndex: index, t: runner.elapsed };
  logEvent(runner, `New survey ring ahead (ring ${index + 1}).`);
}

// How far a ring is through its spawn-in: 0 the moment it appears, 1
// after RING_SPAWN_IN_S seconds (ease-out). The render side scales the
// ring mesh from ~0.6 to 1 and/or fades its opacity 0 to 1 with this
// value; the simulation never reads it. Rings present at mission start
// (spawnedAt 0) fade in over the first 0.8 s the same way.
export const RING_SPAWN_IN_S = 0.8;
export function ringSpawnProgress(runner, ring) {
  if (!ring || typeof ring.spawnedAt !== 'number') return 1;
  const age = (runner.elapsed || 0) - ring.spawnedAt;
  if (age <= 0) return 0;
  if (age >= RING_SPAWN_IN_S) return 1;
  const t = age / RING_SPAWN_IN_S;
  return 1 - (1 - t) * (1 - t);
}

// ---- Strip geometry -------------------------------------------------------
// A strip may be the full layout object ({center, heading, length, width})
// or the legacy shorthand ({x, z, radius}). Returns null when absent.
function stripGeom(strip) {
  if (!strip) return null;
  const center = strip.pos || strip.center || { x: strip.x || 0, z: strip.z || 0 };
  return {
    cx: center.x || 0,
    cz: center.z || 0,
    heading: strip.heading || 0,
    length: strip.length || (strip.radius ? strip.radius * 2 : 800),
    width: strip.width || (strip.radius ? strip.radius * 2 : 30),
    radius: strip.radius || null,
  };
}

// Is pos on (or just past the end of) the strip? Perpendicular distance to
// the centreline + along-track distance, not a radial blob — a landing 800 m
// past the threshold is not a runway landing.
function onStrip(pos, strip, marginPerp = 15, marginAlong = 50) {
  const g = stripGeom(strip);
  if (!g) return false;
  if (g.radius && !strip.length && !strip.width) {
    return distXZ(pos, { x: g.cx, z: g.cz }) <= g.radius;
  }
  const fx = -Math.sin(g.heading), fz = -Math.cos(g.heading);
  const px = -Math.cos(g.heading), pz = Math.sin(g.heading);
  const dx = (pos.x || 0) - g.cx, dz = (pos.z || 0) - g.cz;
  const along = dx * fx + dz * fz;
  const perp = Math.abs(dx * px + dz * pz);
  return perp <= g.width / 2 + marginPerp && Math.abs(along) <= g.length / 2 + marginAlong;
}

function onHomeRunway(runner, pos) {
  return onStrip(pos, runner.runway);
}
function onGlacierStrip(runner, pos) {
  return onStrip(pos, runner.glacierStrip);
}
// Free-patrol "land anywhere safe": flat ground, gentle sink, wings level.
// The slope comes from the flight state (main.js samples the terrain and
// the flight model records it on touchdown); with no slope reading an
// off-strip landing is NOT trusted as safe.
function safeOffStripLanding(state) {
  const slope = typeof state.touchdownSlope === 'number'
    ? state.touchdownSlope
    : typeof state.groundSlope === 'number' ? state.groundSlope : null;
  if (slope === null) return false;
  const sink = Math.abs(state.touchdownSinkRate || 0);
  const bank = Math.abs(state.touchdownBankDeg || 0);
  return slope <= 0.18 && sink <= 5 && bank <= 20;
}

// A landing only counts toward an objective after a real flight: airborne
// for >10 s, or having flown >500 m from the spawn at some point. (The
// landing itself is on the home runway, i.e. AT the spawn, so the distance
// has to be the maximum reached during the flight, not the distance at
// touchdown.)
function landingGate(runner, state) {
  if ((runner.airtime || 0) >= 10) return true;
  return (runner._maxDistFromSpawn || 0) >= 500;
}

function crashFailReason(state) {
  const sink = Math.abs(state.touchdownSinkRate || 0);
  switch (state.crashCause) {
    case 'terrain':
      return `Terrain strike — flew into rising ground (impact ${sink.toFixed(1)} m/s).`;
    case 'stall':
      return `Stalled and hit the ground at ${sink.toFixed(1)} m/s sink — nose down and full throttle to recover.`;
    case 'hard-landing':
      return `Hard landing — sink rate ${sink.toFixed(1)} m/s (limit 9 m/s).`;
    case 'overspeed':
      return `Touchdown too fast — ${(state.crashSpeedMs || 0).toFixed(0)} m/s (limit 55 m/s).`;
    case 'bank':
      return `Touchdown banked ${(state.touchdownBankDeg || 0).toFixed(0)}° (limit 35°).`;
    default:
      return 'Aircraft crashed.';
  }
}

function handleLanding(runner, state) {
  const judged = judgeLanding(state, runner.runway || {});
  runner.landingGrade = judged.grade;
  runner.landingScore = gradeToScore(judged.grade);
  logEvent(runner, `Landed: grade ${judged.grade}. ${judged.notes.join(' ')}`);
  if (state.crashed) return;
  // Landings only count on the ground, after a real flight. A bounce off
  // the runway on takeoff, or a touchdown mid-air in the telemetry, does
  // not complete anything — and the win check below also requires the
  // aircraft to be on the ground.
  if (!state.onGround) return;
  if (!landingGate(runner, state)) {
    logEvent(runner, 'Touchdown too soon after takeoff — not a landing yet.');
    return;
  }

  const home = onHomeRunway(runner, state.pos);
  const glacier = onGlacierStrip(runner, state.pos);

  if (runner.missionId === 'glacier-pickup') {
    if (!runner.objectives.find((o) => o.id === 'land-glacier').done && glacier) {
      completeObjective(runner, 'land-glacier');
    } else if (runner.pickupDone && home) {
      // The return leg ends on the HOME runway only: landing back on the
      // glacier after the pickup must not complete 'land'.
      completeObjective(runner, 'land');
    } else if (runner.pickupDone && !home) {
      logEvent(runner, 'Landed away from the home runway — the return leg is not complete.');
    }
    return;
  }

  if (runner.missionId === 'free-patrol') {
    if (home || glacier || onStrip(state.pos, runner.hutStrip) || safeOffStripLanding(state)) {
      completeObjective(runner, 'land');
    } else {
      logEvent(runner, 'Landing not safe — steep ground or far from any strip.');
    }
    return;
  }

  // Every other mission's 'land' objective is the home runway, full stop.
  if (runner.objectives.some((o) => o.id === 'land')) {
    if (home) {
      completeObjective(runner, 'land');
    } else {
      logEvent(runner, 'Landed away from the home runway — not a runway landing.');
    }
  }
}

export function updateMission(runner, state, dt) {
  if (!runner || runner.status !== 'active') return runner;
  const step = clamp(typeof dt === 'number' ? dt : 1 / 60, 0, 0.05);
  if (step <= 0) return runner;
  runner.elapsed += step;

  // --- Crash: distinct reason per cause, and no stale landing grade ---
  if (state.crashed) {
    runner.landingGrade = 'CRASH';
    runner.landingScore = 0;
    finishFail(runner, crashFailReason(state));
    return runner;
  }
  if (runner.elapsed > runner._timeLimitS) {
    finishFail(runner, 'Time limit expired (20 minutes).');
    return runner;
  }

  // --- Landing detection (edge-triggered) BEFORE the fuel-fail checks:
  // touching down on the runway with fuel exactly 0 is a landing, not a
  // fuel failure. If the landing completes every objective, the fuel
  // checks below are skipped and the win check at the end wins.
  if (state.landed && !runner._wasLanded) {
    handleLanding(runner, state);
  }
  runner._wasLanded = !!state.landed;

  // --- Fail states (reachable in every mission) ---
  const fuel = state.fuelKg || 0;
  if (!allObjectivesDone(runner)) {
    if (fuel <= 0 && state.onGround && !state._wasAirborne && runner.elapsed > 10) {
      finishFail(runner, 'Out of fuel before takeoff.');
      return runner;
    }
    if (fuel <= 0 && state.onGround && runner.missionId === 'whiteout-return') {
      // Ran dry on the ground in the storm without landing on the runway.
      finishFail(runner, 'Out of fuel in the whiteout.');
      return runner;
    }
  }

  // --- Airtime ---
  const airborne = !state.onGround && (state.altitudeAGL || 0) > 2;
  if (airborne) {
    runner.airtime += step;
    runner._wasAirborne = true;
    const dSpawn = distXZ(state.pos, runner._spawnPos || { x: 0, z: 0 });
    if (dSpawn > (runner._maxDistFromSpawn || 0)) runner._maxDistFromSpawn = dSpawn;
    if (runner.airtime >= 180) completeObjective(runner, 'patrol-time');
  }

  // --- Takeoff objectives ---
  if (airborne && (state.altitudeAGL || 0) > 10) {
    if (runner.missionId === 'glacier-pickup' && runner.pickupDone) {
      completeObjective(runner, 'takeoff-heavy');
    } else {
      completeObjective(runner, 'takeoff');
    }
  }

  // --- Rings: pass through the hole, not beside the torus ---
  // The ring is a vertical torus; the aircraft must cross its plane within
  // the inner radius. Flying past at the same 3-D distance but outside the
  // hole (e.g. 25 m to the side of a 26 m ring) does not count.
  // In a progressive mission an inactive ring is not in the world yet, so
  // it cannot be passed (and the HUD target stays on the active ring).
  for (const ring of runner.rings) {
    if (ring.passed || ring.active === false) continue;
    const n = ring.normal || { x: 0, y: 0, z: 1 };
    const dx = (state.pos.x || 0) - ring.pos.x;
    const dy = (state.pos.y || 0) - ring.pos.y;
    const dz = (state.pos.z || 0) - ring.pos.z;
    const planeDist = Math.abs(dx * n.x + dy * n.y + dz * n.z);
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const radial = Math.sqrt(Math.max(0, dist * dist - planeDist * planeDist));
    if (planeDist <= 4 && radial <= ring.radius - 2) {
      ring.passed = true;
      runner.ringsPassed += 1;
      logEvent(runner, `Ring passed (${runner.ringsPassed}).`);
      checkRings(runner);
      spawnNextRing(runner);
    }
  }

  // --- Glacier pickup: stop on the strip to load the climber ---
  if (
    runner.missionId === 'glacier-pickup' &&
    runner.objectives.find((o) => o.id === 'land-glacier').done &&
    !runner.pickupDone &&
    state.onGround &&
    runner.glacierStrip
  ) {
    const strip = runner.glacierStrip;
    const near = onStrip(state.pos, strip);
    const speed = Math.hypot(state.vel.x, state.vel.z);
    if (near && speed < 2) {
      runner._stopTimer += step;
      if (runner._stopTimer >= 2) {
        runner.pickupDone = true;
        state.payloadKg = (state.payloadKg || 0) + 80; // climber + gear
        completeObjective(runner, 'pickup');
        logEvent(runner, 'Climber aboard (+80 kg).');
      }
    } else {
      runner._stopTimer = 0;
    }
  }

  // --- Free-patrol random incidents (seeded rng only) ---
  // Gust and turbulence are real now, not just text: a gust shoves the
  // aircraft, turbulence shakes the airframe (damage) and shoves it too.
  if (runner.missionId === 'free-patrol') {
    runner._incidentTimer -= step;
    if (runner._incidentTimer <= 0) {
      const pick = INCIDENTS[Math.floor(runner._rng() * INCIDENTS.length)];
      const incident = { type: pick.type, text: pick.text, t: runner.elapsed };
      runner.incidents.push(incident);
      runner.activeIncident = incident;
      logEvent(runner, `Incident: ${pick.text}`);
      if (pick.type === 'icing') state.iceKg = clamp((state.iceKg || 0) + 3, 0, 40);
      if (pick.type === 'engine-rough' && state.damage) {
        state.damage.engine = clamp((state.damage.engine || 0) + 0.1, 0, 1);
      }
      if (pick.type === 'gust' && state.vel) {
        state.vel.x += (runner._rng() * 2 - 1) * 5;
        state.vel.z += (runner._rng() * 2 - 1) * 5;
        state.vel.y += (runner._rng() * 2 - 1) * 2;
        logEvent(runner, 'Gust shoved the aircraft sideways.');
      }
      if (pick.type === 'turbulence' && state.damage) {
        state.damage.controls = clamp((state.damage.controls || 0) + 0.04, 0, 1);
        state.damage.engine = clamp((state.damage.engine || 0) + 0.02, 0, 1);
        if (state.vel) {
          state.vel.x += (runner._rng() * 2 - 1) * 2;
          state.vel.y += (runner._rng() * 2 - 1) * 2;
        }
        logEvent(runner, 'Turbulence shook the airframe (controls damaged).');
      }
      // Next incident in 25–45 s, from the same seeded stream.
      runner._incidentTimer = 25 + runner._rng() * 20;
    }
  }

  // --- Win check: only on the ground. Every mission ends with a landing,
  // so a win declared while still airborne (e.g. after a bounce that
  // completed 'land' early) is a bug, not a victory.
  if (allObjectivesDone(runner) && state.onGround) finishWin(runner, state);
  return runner;
}

// Drop one charge. Returns { ok, ringIndex, dropped } — dropped is false
// when no charge was spent (no charges left, or no target ring anywhere
// near: dropping on empty ground no longer wastes a limited charge).
// A hit means the charge actually passes through the ring's hole: a charge
// released with the aircraft's velocity keeps that velocity and falls under
// gravity, so it crosses the ring plane ahead of the aircraft; a hovering
// drop falls straight down through the hole. The old window (40 m
// horizontal, -10..+60 m vertical against a 22 m ring) counted drops that
// never went near the ring.
export function dropCharge(runner, state) {
  if (!runner || runner.status !== 'active') return { ok: false, reason: 'mission not active', dropped: false };
  if (runner.chargesLeft <= 0) return { ok: false, reason: 'no charges left', dropped: false };

  // No ring within 150 m horizontally: nothing to hit — keep the charge.
  const nearAny = runner.rings.some(
    (r) => !r.passed && distXZ(state.pos, r.pos) <= 150,
  );
  if (!nearAny) return { ok: false, reason: 'No target ring below — charge kept.', dropped: false };

  runner.chargesLeft -= 1;
  state.payloadKg = Math.max(0, (state.payloadKg || 0) - 12);

  const vx = (state.vel && state.vel.x) || 0;
  const vy = (state.vel && state.vel.y) || 0;
  const vz = (state.vel && state.vel.z) || 0;
  let hitIndex = -1;
  for (let i = 0; i < runner.rings.length; i++) {
    const ring = runner.rings[i];
    if (ring.passed) continue;
    const R = ring.radius;
    const dx = (state.pos.x || 0) - ring.pos.x;
    const dy = (state.pos.y || 0) - ring.pos.y;
    const dz = (state.pos.z || 0) - ring.pos.z;
    if (dy < -2 || dy > 80) continue; // charge must start above the ring
    // Vertical drop (hovering / slow): falls straight down through the hole.
    if (Math.abs(dz) <= 2 && Math.abs(dx) <= R - 2 && dy <= 60) {
      hitIndex = i;
      break;
    }
    // Ballistic drop: charge keeps the aircraft's velocity, falls at 9.81
    // m/s^2, and must cross the ring plane (z = ring.z) inside the hole.
    if (Math.abs(vz) > 1) {
      const t = -dz / vz;
      if (t > 0 && t < 6) {
        const xAt = (state.pos.x || 0) + vx * t;
        const yAt = (state.pos.y || 0) + vy * t - 4.905 * t * t;
        const radial = Math.hypot(xAt - ring.pos.x, yAt - ring.pos.y);
        if (radial <= R - 2) {
          hitIndex = i;
          break;
        }
      }
    }
  }
  if (hitIndex >= 0) {
    runner.rings[hitIndex].passed = true;
    runner.ringsPassed += 1;
    const dropObj = runner.objectives.find((o) => o.kind === 'drop' && !o.done);
    if (dropObj) completeObjective(runner, dropObj.id);
    logEvent(runner, `Charge on target (ring ${hitIndex + 1}).`);
    if (allObjectivesDone(runner) && state.onGround) finishWin(runner, state);
    return { ok: true, ringIndex: hitIndex, dropped: true };
  }
  logEvent(runner, 'Charge dropped — missed the ring.');
  if (runner.chargesLeft <= 0) {
    const dropsDone = runner.objectives.filter((o) => o.kind === 'drop' && o.done).length;
    const dropsTotal = runner.objectives.filter((o) => o.kind === 'drop').length;
    if (dropsDone < dropsTotal) {
      finishFail(runner, 'Out of charges with targets remaining.');
      return { ok: false, reason: 'missed, no charges left', dropped: true };
    }
  }
  return { ok: false, reason: 'missed the ring', dropped: true };
}

export function missionStatus(runner) {
  if (!runner) return null;
  return {
    missionId: runner.missionId,
    missionName: runner.missionName,
    status: runner.status,
    failReason: runner.failReason,
    elapsed: runner.elapsed,
    airtime: runner.airtime,
    ringsPassed: runner.ringsPassed,
    ringsTotal: runner.rings.length,
    progressiveRings: !!runner.progressiveRings,
    activeRingIndex: runner.rings.findIndex((r) => r.active && !r.passed),
    lastRingSpawn: runner.lastRingSpawn ? { ...runner.lastRingSpawn } : null,
    // Per-ring state for the render side: only the active ring is in the
    // world (progressive missions); inactive rings are not shown yet.
    rings: runner.rings.map((r) => ({
      pos: { ...r.pos },
      radius: r.radius,
      passed: r.passed,
      active: r.active !== false,
      spawnedAt: r.spawnedAt,
    })),
    chargesLeft: runner.chargesLeft,
    objectives: runner.objectives.map((o) => ({ id: o.id, text: o.text, done: o.done })),
    incidents: runner.incidents.map((i) => ({ ...i })),
    activeIncident: runner.activeIncident ? { ...runner.activeIncident } : null,
    landingGrade: runner.landingGrade,
    score: runner.score,
    events: runner.events.map((e) => ({ ...e })),
  };
}

// Debrief snapshot for the end-of-mission screen.
export function missionDebrief(runner) {
  const s = missionStatus(runner);
  if (!s) return null;
  return {
    missionId: s.missionId,
    missionName: s.missionName,
    status: s.status,
    failReason: s.failReason,
    score: s.score,
    landingGrade: s.landingGrade,
    elapsed: s.elapsed,
    airtime: s.airtime,
    ringsPassed: s.ringsPassed,
    ringsTotal: s.ringsTotal,
    chargesLeft: s.chargesLeft,
    events: s.events,
  };
}
