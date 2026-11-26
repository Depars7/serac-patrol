// Serac Patrol — flight model (aerodynamics).
// Plain-math module: no three.js, no DOM. Fixed-step friendly (dt ~ 1/60).
// Method notes (physics-tuning skill): integrate forces in the fixed step with
// that step's dt, clamp dt after a hitch, cap speed so one step cannot tunnel
// through thin geometry, clamp every value so the state can never go NaN.
import { icingPenalty } from './icingModel.js';
import { damageEffects, applyImpactDamage } from './damageModel.js';

// ---- Aircraft constants (STOL ski plane, tuned for feel, not a real type) ----
export const AIRCRAFT = {
  emptyMassKg: 950,
  wingAreaM2: 16.5,
  maxThrustN: 3800,
  stallSpeedCleanMs: 22, // clean, no flaps, no ice
  rotationSpeedMs: 27,
  maxSpeedMs: 75,
  maxSinkRateMs: 9, // touchdown harder than this is a crash
  cruiseSpeedMs: 45,
  clMax: 1.55,
  cd0: 0.045,
};

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);
const TAU = Math.PI * 2;
function wrapAngle(a) {
  let r = a % TAU;
  if (r > Math.PI) r -= TAU;
  if (r < -Math.PI) r += TAU;
  return r;
}

export function createFlightState(spawn = {}) {
  const s = spawn || {};
  const pos = s.pos || { x: 0, y: 0, z: 0 };
  return {
    pos: { x: pos.x || 0, y: pos.y || 0, z: pos.z || 0 },
    vel: { x: 0, y: 0, z: 0 },
    heading: typeof s.heading === 'number' ? s.heading : 0, // rad, 0 = -Z
    pitch: 0,
    roll: 0,
    throttle: 0,
    flaps: 0,
    airspeed: 0,
    verticalSpeed: 0,
    altitudeAGL: Math.max(0, pos.y || 0),
    onGround: true,
    stalled: false,
    buffet: 0, // 0..1 stall buffet intensity (game-feel hook for the renderer)
    crashed: false,
    landed: false,
    fuelKg: 120,
    fuelCapacityKg: 160,
    iceKg: 0,
    payloadKg: 0,
    damage: { engine: 0, controls: 0, skis: 0, fuelLeak: 0 },
    input: { pitch: 0, roll: 0, yaw: 0 },
    // touchdown bookkeeping, filled by stepAerodynamics on ground contact
    touchdownSinkRate: 0,
    touchdownBankDeg: 0,
    touchdownCentrelineErrorM: 0,
    _wasAirborne: false,
    _stallTimer: 0, // time AoA has spent past the stall angle (transient overshoot must not trip a stall)
    crashCause: null, // 'terrain' | 'stall' | 'hard-landing' | 'overspeed' | 'bank'
    crashSpeedMs: 0,
    stallWarning: false, // AoA near stall: warn before the stall itself
    touchdownSlope: null, // terrain slope at touchdown, measured by the flight model (null = never measured: an off-strip landing must NOT be trusted as safe)
    touchdownImpactMs: 0,
  };
}

function totalMassKg(state) {
  const ice = icingPenalty(state);
  return (
    AIRCRAFT.emptyMassKg +
    (state.fuelKg || 0) +
    (state.payloadKg || 0) +
    ice.extraWeightKg
  );
}

function stallSpeedMs(state) {
  const ice = icingPenalty(state);
  // Flaps lower stall speed; ice raises it.
  const flapFactor = 1 - 0.22 * clamp(state.flaps, 0, 1);
  return Math.max(12, AIRCRAFT.stallSpeedCleanMs * flapFactor + ice.stallSpeedIncrease);
}

// Angle of attack (rad): pitch relative to the flight-path angle.
function angleOfAttack(state, airVel) {
  const horiz = Math.hypot(airVel.x, airVel.z);
  const flightPath = Math.atan2(airVel.y, Math.max(horiz, 0.001));
  return wrapAngle(state.pitch - flightPath);
}

// Aircraft up vector in world space (rotation order YXZ: pitch, heading,
// -roll, matching the renderer's plane.rotation.set(pitch, heading, -roll)).
function bodyUp(state) {
  const h = state.heading, p = state.pitch, r = state.roll;
  const sr = Math.sin(r), cr = Math.cos(r), sp = Math.sin(p);
  const sh = Math.sin(h), ch = Math.cos(h);
  return {
    x: sr * ch + cr * sp * sh,
    y: cr * Math.cos(p),
    z: -sr * sh + cr * sp * ch,
  };
}

export function stepAerodynamics(state, input, env, dt) {
  if (!state || state.crashed) return state;
  const e = env || {};
  const wind = e.wind || { x: 0, z: 0 };
  const rho = typeof e.airDensity === 'number' && e.airDensity > 0 ? e.airDensity : 1.225;
  const g = typeof e.gravity === 'number' && e.gravity > 0 ? e.gravity : 9.81;
  const groundH = typeof e.groundHeight === 'number' ? e.groundHeight : 0;
  // Clamp dt: a hitch must never launch the aircraft (physics-tuning gotcha).
  const step = clamp(typeof dt === 'number' ? dt : 1 / 60, 0, 0.05);
  if (step <= 0) return state;
  // Any step spent in the air counts as having been airborne — including an
  // airborne spawn (whiteout), which previously left _wasAirborne false so
  // a soft landing + full stop never counted as landed.
  if (!state.onGround) state._wasAirborne = true;

  const inp = input || state.input || { pitch: 0, roll: 0, yaw: 0 };
  const dmg = damageEffects(state);
  const ice = icingPenalty(state);
  const control = dmg.controlFactor; // 0..1, damaged controls respond weakly

  // --- Control inputs (rate-limited, damage-scaled) ---
  const pitchRate = 0.55 * control;
  const rollRate = 1.6 * control;
  const yawRate = 0.5 * control;
  state.input = {
    pitch: clamp(inp.pitch || 0, -1, 1),
    roll: clamp(inp.roll || 0, -1, 1),
    yaw: clamp(inp.yaw || 0, -1, 1),
  };
  state.throttle = clamp(
    typeof inp.throttle === 'number' ? inp.throttle : state.throttle,
    0,
    1,
  );
  if (typeof inp.flaps === 'number') state.flaps = clamp(inp.flaps, 0, 1);

  // Air-relative velocity (wind is the moving air mass).
  const airVel = {
    x: state.vel.x - (wind.x || 0),
    y: state.vel.y,
    z: state.vel.z - (wind.z || 0),
  };
  const airspeed = Math.hypot(airVel.x, airVel.y, airVel.z);
  state.airspeed = airspeed;

  const mass = Math.max(400, totalMassKg(state));
  const stallSpeed = stallSpeedMs(state);
  const groundNow = state.pos.y - groundH;

  // --- Attitude ---
  // Stick position sets a TARGET attitude; the aircraft eases toward it at
  // a limited rate (so releasing the stick holds attitude instead of
  // winding pitch up forever). Damage scales the response rate.
  const pitchTargetAir = state.input.pitch * 0.45;
  const rollTarget = state.input.roll * 0.9;
  const approach = (cur, target, rate) => {
    const d = clamp(target - cur, -rate * step, rate * step);
    return cur + d;
  };
  if (state.onGround) {
    // On skis: roll stays near level, but the pilot can pull the nose up to
    // rotate for takeoff (capped well below the airborne pitch limit).
    state.pitch = approach(state.pitch, state.input.pitch * 0.2, pitchRate * 0.7);
    // Stall only matters in the air: on the ground the wing is not flying
    // yet, and the stall-drag bucket must not trap the takeoff roll at
    // rotation speed (stall speed ~ rotation speed by design).
    state.stalled = false;
    state.stallWarning = false;
    state.buffet = clamp(state.buffet - step * 3, 0, 1);
    state.roll = approach(state.roll, 0, rollRate);
    state.heading = wrapAngle(
      state.heading + state.input.yaw * yawRate * 0.6 * step * clamp(airspeed / 10, 0, 1),
    );
    // Weathervaning on the ground: at low speed a crosswind swings the nose
    // into the wind (target heading = wind-from direction).
    const windSpeed = Math.hypot(wind.x || 0, wind.z || 0);
    if (windSpeed > 3 && airspeed < 12) {
      const windFromHeading = Math.atan2(wind.x || 0, wind.z || 0);
      state.heading = wrapAngle(
        state.heading +
          wrapAngle(windFromHeading - state.heading) * 0.03 * step * clamp(windSpeed / 10, 0, 1),
      );
    }
  } else {
    // Stall from the AoA margin, not from a speed gate: the old gate
    // (airspeed < 22 && AoA > 0.18) was unreachable clean — a pull-up at
    // idle mushed into a dive with stalled=false because speed stayed
    // above 22 while AoA ran past 1 rad. Stall when AoA exceeds the stall
    // angle and stays there (a hard pull-up overshoots AoA briefly while
    // the flight path catches up — that transient must not trip it), or
    // when slow AND at high AoA; warn (buffet) before it bites.
    const aoa = angleOfAttack(state, airVel);
    const stallAoA = 0.26;
    state.stallWarning =
      aoa > 0.2 || (airspeed < stallSpeed * 1.15 && aoa > 0.12);
    if (aoa > stallAoA || (airspeed < stallSpeed && aoa > 0.18)) {
      state._stallTimer = (state._stallTimer || 0) + step;
    } else {
      state._stallTimer = Math.max(0, (state._stallTimer || 0) - step * 2);
    }
    const stalled = state._stallTimer > 1.0 || aoa > 0.4;
    state.stalled = stalled;
    state.buffet = stalled
      ? clamp(state.buffet + step * 4, 0, 1)
      : state.stallWarning
        ? clamp(state.buffet + step * 2, 0, 0.5)
        : clamp(state.buffet - step * 3, 0, 1);
    if (stalled) {
      // Nose drops on its own and pilot pitch is ignored until unstalled:
      // the old code let the pitch approach fight the nose-drop, so a
      // stalled aircraft held pitch and never recovered.
      state.pitch = clamp(state.pitch - 0.8 * step, -0.6, 0.55);
    } else {
      state.pitch = approach(state.pitch, pitchTargetAir, pitchRate);
    }
    state.pitch = clamp(state.pitch, -0.6, 0.55);
    state.roll = approach(state.roll, rollTarget, rollRate);
    state.roll = clamp(state.roll, -1.1, 1.1);
    // Coordinated turn: heading rate from bank. Bank right (positive roll,
    // right wing down) turns RIGHT, so heading decreases — the old positive
    // sign turned the nose left while banked lift pulled right, opening a
    // 26° skid the crosswind coupling then fought, bleeding all the speed.
    const turnRate =
      airspeed > 1 ? (-g * Math.tan(state.roll)) / Math.max(airspeed, 5) : 0;
    state.heading = wrapAngle(
      state.heading + turnRate * step + state.input.yaw * yawRate * 0.25 * step,
    );
  }

  // --- Forces ---
  const ch = Math.cos(state.heading);
  const sh = Math.sin(state.heading);
  const cp = Math.cos(state.pitch);
  // Forward unit vector (heading 0 = -Z).
  const fwd = { x: -sh * cp, y: Math.sin(state.pitch), z: -ch * cp };

  const aoa = angleOfAttack(state, airVel);
  // Lift coefficient: linear in AoA, capped, collapses past the stall angle.
  const stallAoA = 0.26;
  let cl;
  if (Math.abs(aoa) <= stallAoA) {
    cl = clamp(0.25 + 5.2 * aoa, -0.6, AIRCRAFT.clMax);
  } else {
    // Past stall, lift falls off hard (separated flow), not just a little.
    const over = Math.min(Math.abs(aoa) - stallAoA, 0.5);
    cl = clamp(0.85 - over * 3.0, 0.15, AIRCRAFT.clMax);
  }
  cl += 0.35 * state.flaps;
  const q = 0.5 * rho * airspeed * airspeed; // dynamic pressure
  let lift = q * AIRCRAFT.wingAreaM2 * cl;
  // Ground effect: extra lift within one wingspan of the ground, plus less
  // induced drag (the wing's downwash cannot develop near the surface).
  const agl = Math.max(0, groundNow);
  const geFactor = agl < 8 && airspeed > 10 ? 1 - agl / 8 : 0;
  if (geFactor > 0) lift *= 1 + 0.18 * geFactor;
  // Lift is perpendicular to the air-relative velocity, in the plane of the
  // aircraft's up vector — NOT world-up. World-up lift fed the AoA back
  // into itself (climb -> flight path follows pitch -> AoA never grows ->
  // stall unreachable), and banked lift pushed the aircraft forward in a
  // turn. Perpendicular lift turns the aircraft but does no work.
  const up = bodyUp(state);
  let liftDir = { x: up.x, y: up.y, z: up.z };
  if (airspeed > 0.001) {
    const vh = { x: airVel.x / airspeed, y: airVel.y / airspeed, z: airVel.z / airspeed };
    const dot = up.x * vh.x + up.y * vh.y + up.z * vh.z;
    liftDir = { x: up.x - vh.x * dot, y: up.y - vh.y * dot, z: up.z - vh.z * dot };
    const len = Math.hypot(liftDir.x, liftDir.y, liftDir.z);
    if (len > 0.2) {
      liftDir.x /= len;
      liftDir.y /= len;
      liftDir.z /= len;
    } else {
      liftDir = { x: 0, y: 1, z: 0 };
    }
  }

  const inducedDrag = 0.045 * cl * cl * (1 - 0.3 * geFactor);
  const cd =
    AIRCRAFT.cd0 +
    inducedDrag +
    0.06 * state.flaps +
    ice.extraDrag +
    (state.stalled ? 0.25 : 0) +
    (state.onGround ? 0.02 : 0) +
    0.035 * state.roll * state.roll; // turn drag: banked flight pays in drag
  let drag = q * AIRCRAFT.wingAreaM2 * cd;

  const thrust =
    AIRCRAFT.maxThrustN * state.throttle * dmg.thrustFactor * (state.fuelKg > 0 ? 1 : 0);

  // Acceleration (semi-implicit Euler: velocity first, then position).
  const ax = { x: 0, y: -g, z: 0 };
  // Thrust along the nose.
  ax.x += (thrust / mass) * fwd.x;
  ax.y += (thrust / mass) * fwd.y;
  ax.z += (thrust / mass) * fwd.z;
  // Lift along liftDir (perpendicular to velocity): it turns the aircraft
  // but does no work, so a banked turn cannot gain speed from lift, and
  // the vertical component is lift * cos(roll) — a bank costs altitude
  // unless the pilot pulls.
  ax.x += (lift / mass) * liftDir.x;
  ax.y += (lift / mass) * liftDir.y;
  ax.z += (lift / mass) * liftDir.z;
  // Drag opposes air-relative motion.
  if (airspeed > 0.001) {
    const d = drag / mass / airspeed;
    ax.x -= d * airVel.x;
    ax.y -= d * airVel.y;
    ax.z -= d * airVel.z;
  }
  // Crosswind coupling: only the wind component across the heading carries
  // the aircraft (along-track wind is already in the air-relative forces).
  // The old ground-only 0.02 nudge gave ~43 m drift in 20 s at 10 m/s wind.
  // Ground coupling lives after ski friction below — friction would zero
  // out a slow wind-driven slide every step if it ran here.
  if (!state.onGround) {
    const px = -Math.cos(state.heading);
    const pz = Math.sin(state.heading);
    const crossWind = (wind.x || 0) * px + (wind.z || 0) * pz;
    const crossVel = state.vel.x * px + state.vel.z * pz;
    const push = (crossWind - crossVel) * 0.25;
    ax.x += push * px;
    ax.z += push * pz;
  }

  state.vel.x += ax.x * step;
  state.vel.y += ax.y * step;
  state.vel.z += ax.z * step;

  // Speed cap: speed / tick-rate must stay below the thinnest collider.
  const spd = Math.hypot(state.vel.x, state.vel.y, state.vel.z);
  if (spd > AIRCRAFT.maxSpeedMs) {
    const k = AIRCRAFT.maxSpeedMs / spd;
    state.vel.x *= k;
    state.vel.y *= k;
    state.vel.z *= k;
  }

  // --- Ground / ski interaction ---
  const newAgl = state.pos.y - groundH;
  if (state.onGround) {
    // Ski slide friction: rolling resistance + braking when throttle is low.
    // The low-throttle brake only bites above 2 m/s: a parked aircraft
    // must still be able to creep in a crosswind instead of being glued
    // down by the brake every step.
    const horizSpeed = Math.hypot(state.vel.x, state.vel.z);
    if (horizSpeed > 0.01) {
      const mu = 0.06 * dmg.skiFactor + (state.throttle < 0.05 && horizSpeed > 2 ? 0.25 : 0);
      const decel = Math.min(horizSpeed, mu * g * step);
      const k = (horizSpeed - decel) / horizSpeed;
      state.vel.x *= k;
      state.vel.z *= k;
    }
    // Wind creep on the ground: the crosswind component across the heading
    // pushes the parked aircraft sideways, applied after friction.
    {
      const px = -Math.cos(state.heading);
      const pz = Math.sin(state.heading);
      const crossWind = (wind.x || 0) * px + (wind.z || 0) * pz;
      const crossVel = state.vel.x * px + state.vel.z * pz;
      const push = (crossWind - crossVel) * 0.07;
      state.vel.x += push * px * step;
      state.vel.z += push * pz * step;
    }
    // Takeoff: rotate once past rotation speed with enough lift/thrust.
    const canFly = airspeed > AIRCRAFT.rotationSpeedMs && lift > mass * g * 0.75;
    if (canFly && state.pitch > 0.05) {
      state.onGround = false;
      state._wasAirborne = true;
      state.landed = false;
      // Lift clear of the strip IN THIS STEP: without this, pos.y is still
      // exactly groundH and vel.y is slightly negative (lift < weight), so
      // the touchdown block below fires in the SAME step, multiplies vel by
      // 0.92 and puts the aircraft back on the ground. The roll then
      // re-accelerates, trips the same trap again, and the speed sawtooths
      // at ~33 m/s forever — takeoff was impossible (found by the post-fix
      // browser playtest + a Node repro: 60 s at full throttle, v stuck
      // 30–32, pitch 0.07, never airborne). Clearance is 1.0 m (was 0.5):
      // past the runway end the valley floor rises ~0.2 m per metre, so a
      // 0.5 m hop was eaten in ~2 m of travel and the plane machine-gunned
      // touchdowns, 8% speed each, until it rolled back down the slope.
      state.pos.y = groundH + 1.0;
      state.vel.y = Math.max(state.vel.y, 1.5);
    } else {
      state.pos.y = groundH;
      state.vel.y = 0;
    }
  }

  state.pos.x += state.vel.x * step;
  state.pos.y += state.vel.y * step;
  state.pos.z += state.vel.z * step;

  state.verticalSpeed = state.vel.y;
  state.altitudeAGL = Math.max(0, state.pos.y - groundH);

  // --- Touchdown / crash detection ---
  // Terrain slope from the environment (main.js samples heightAt around the
  // aircraft; harness envs without it default to flat). The terrain normal
  // turns a level flight into a hillside into an impact speed, not a sink
  // rate — flying at 40 m/s into a 30° slope hits at ~20 m/s.
  const slopeX = typeof e.terrainSlopeX === 'number' ? e.terrainSlopeX : 0;
  const slopeZ = typeof e.terrainSlopeZ === 'number' ? e.terrainSlopeZ : 0;
  const slopeMag = Math.hypot(slopeX, slopeZ);
  const nLen = Math.hypot(slopeX, 1, slopeZ);
  const nrm = { x: -slopeX / nLen, y: 1 / nLen, z: -slopeZ / nLen };
  if (!state.onGround && state.pos.y <= groundH) {
    const penetration = groundH - state.pos.y;
    state.pos.y = groundH;
    const sink = -state.vel.y; // positive = descending
    const bankDeg = Math.abs(state.roll) * (180 / Math.PI);
    const impact = Math.max(
      0,
      -(state.vel.x * nrm.x + state.vel.y * nrm.y + state.vel.z * nrm.z),
    );
    const speedNow = Math.hypot(state.vel.x, state.vel.y, state.vel.z);
    state.touchdownSinkRate = impact;
    state.touchdownImpactMs = impact;
    state.touchdownSlope = slopeMag;
    state.touchdownBankDeg = bankDeg;
    const terrainStrike = penetration > 2 || (slopeMag > 0.45 && impact > 7);
    const hard = impact > AIRCRAFT.maxSinkRateMs;
    const tooFast = speedNow > 55;
    const tooBanked = bankDeg > 35;
    if (terrainStrike || hard || tooFast || tooBanked) {
      state.crashed = true;
      state.crashSpeedMs = speedNow;
      state.crashCause = terrainStrike
        ? 'terrain'
        : state.stalled
          ? 'stall'
          : hard
            ? 'hard-landing'
            : tooFast
              ? 'overspeed'
              : 'bank';
      applyImpactDamage(state, 1, 'hull');
      state.onGround = true;
      state.vel.x = 0;
      state.vel.y = 0;
      state.vel.z = 0;
    } else {
      // A surviving touchdown still wears the airframe in proportion to how
      // hard it was — this is what makes damage (and fuel leaks) reachable.
      const sev = clamp(
        Math.max(
          (impact - 2.5) / 6.5,
          bankDeg > 20 ? 0.25 : 0,
          slopeMag > 0.3 ? 0.2 : 0,
        ),
        0,
        0.9,
      );
      if (sev > 0.05) applyImpactDamage(state, sev, 'hull');
      state.onGround = true;
      state.landed = state._wasAirborne;
      state.vel.y = 0;
      // Gentle touchdown bleeds a little speed into the skis.
      state.vel.x *= 0.92;
      state.vel.z *= 0.92;
    }
  }
  if (state.onGround && state.pos.y <= groundH + 0.001) {
    state.pos.y = groundH;
    if (state.vel.y < 0) state.vel.y = 0;
  }

  // Final safety: no NaN may ever escape the step.
  for (const v of [state.pos, state.vel]) {
    for (const k of ['x', 'y', 'z']) if (!Number.isFinite(v[k])) v[k] = 0;
  }
  for (const k of ['heading', 'pitch', 'roll', 'airspeed', 'verticalSpeed', 'altitudeAGL']) {
    if (!Number.isFinite(state[k])) state[k] = 0;
  }
  state.airspeed = Math.hypot(
    state.vel.x - (wind.x || 0),
    state.vel.y,
    state.vel.z - (wind.z || 0),
  );
  return state;
}
