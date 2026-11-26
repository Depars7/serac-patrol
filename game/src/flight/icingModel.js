// Serac Patrol — icing model. Plain math, no DOM, no three.js.
// Ice grows in cold cloud/storm air and is worse at low throttle (less bleed
// heat); de-ice boots + heat melt it at the cost of fuel.

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

// env: { inCloud:boolean, temperatureC:number, storm:boolean, ... }
// state may carry state.deicing boolean (set by the cockpit/input layer).
export function accumulateIce(state, env, dt) {
  if (!state || state.crashed) return state.iceKg || 0;
  const step = clamp(typeof dt === 'number' ? dt : 1 / 60, 0, 0.05);
  const e = env || {};
  const tempC = typeof e.temperatureC === 'number' ? e.temperatureC : 5;
  const inCloud = !!e.inCloud;
  const storm = !!e.storm;
  // Icing only in the classic band: below freezing but warmer than -20 C.
  const inBand = tempC < 0 && tempC > -20;
  if (!inCloud || !inBand) {
    // Slow sublimation / melt out of cloud in warmer air.
    if (tempC > 2) state.iceKg = Math.max(0, (state.iceKg || 0) - 0.05 * step);
    return state.iceKg || 0;
  }
  const coldFactor = clamp((0 - tempC) / 12, 0.15, 1); // colder = faster, to a point
  const throttleFactor = 1.6 - 0.9 * clamp(state.throttle || 0, 0, 1); // low throttle worse
  const stormFactor = storm ? 2.2 : 1;
  const rateKgS = 0.12 * coldFactor * throttleFactor * stormFactor;
  state.iceKg = clamp((state.iceKg || 0) + rateKgS * step, 0, 40);
  return state.iceKg;
}

// De-ice: consumes fuel, removes ice. Returns kg of ice removed this step.
export function applyDeice(state, dt) {
  if (!state) return 0;
  const step = clamp(typeof dt === 'number' ? dt : 1 / 60, 0, 0.05);
  const ice = state.iceKg || 0;
  if (ice <= 0) return 0;
  if (!state.deicing) return 0;
  const removed = Math.min(ice, 1.5 * step); // 1.5 kg/s melt rate
  state.iceKg = ice - removed;
  // Heat costs fuel: 0.03 kg/s while de-icing is on and ice remains.
  state.fuelKg = Math.max(0, (state.fuelKg || 0) - 0.03 * step);
  return removed;
}

// Penalty applied by aerodynamics: extra weight, extra drag, higher stall speed.
export function icingPenalty(state) {
  const ice = clamp((state && state.iceKg) || 0, 0, 40);
  return {
    extraWeightKg: ice,
    extraDrag: clamp(ice * 0.004, 0, 0.16), // +0.16 Cd at 40 kg of ice
    stallSpeedIncrease: clamp(ice * 0.18, 0, 7.2), // +7.2 m/s at 40 kg
  };
}
