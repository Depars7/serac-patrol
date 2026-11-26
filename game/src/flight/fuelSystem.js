// Serac Patrol — fuel system. Plain math, no DOM, no three.js.
import { damageEffects } from './damageModel.js';

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

// Burn (kg/s): idle ~0.02, full throttle ~0.09, plus a climb penalty.
// At full throttle + climb this is ~0.11 kg/s, so 120 kg lasts ~18 min.
export function burnFuel(state, dt) {
  if (!state || state.crashed) return 0;
  const step = clamp(typeof dt === 'number' ? dt : 1 / 60, 0, 0.05);
  if (step <= 0 || state.fuelKg <= 0) {
    state.fuelKg = Math.max(0, state.fuelKg || 0);
    return 0;
  }
  const throttle = clamp(state.throttle || 0, 0, 1);
  const climb = Math.max(0, state.verticalSpeed || 0);
  const base = 0.02 + 0.07 * throttle * throttle;
  const climbExtra = 0.004 * climb; // ~0.02 kg/s extra at 5 m/s climb
  const leak = damageEffects(state).leakRate; // kg/s from a damaged tank
  const burned = (base + climbExtra + leak) * step;
  state.fuelKg = Math.max(0, state.fuelKg - burned);
  return burned;
}

export function fuelRemainingPercent(state) {
  if (!state) return 0;
  const capacity = typeof state.fuelCapacityKg === 'number' ? state.fuelCapacityKg : 160;
  if (capacity <= 0) return 0;
  return clamp(((state.fuelKg || 0) / capacity) * 100, 0, 100);
}

// Refuel at a hut: only on the ground, engine (nearly) off, fuel below full.
// Returns true while refuelling this step.
export function refuelAtHut(state, dt) {
  if (!state) return false;
  const step = clamp(typeof dt === 'number' ? dt : 1 / 60, 0, 0.05);
  const capacity = typeof state.fuelCapacityKg === 'number' ? state.fuelCapacityKg : 160;
  const onGround = !!state.onGround;
  const engineOff = (state.throttle || 0) < 0.05;
  const needsFuel = (state.fuelKg || 0) < capacity - 0.01;
  if (!onGround || !engineOff || !needsFuel || state.crashed) return false;
  state.fuelKg = Math.min(capacity, (state.fuelKg || 0) + 2.5 * step); // 2.5 kg/s
  return true;
}

// Rough still-air range at cruise: fuel / cruise burn * cruise speed.
export function estimateRangeKm(state) {
  if (!state) return 0;
  const fuel = Math.max(0, state.fuelKg || 0);
  if (fuel <= 0) return 0;
  const cruiseThrottle = 0.55;
  const cruiseBurnKgS = 0.02 + 0.07 * cruiseThrottle * cruiseThrottle; // ~0.041
  const cruiseSpeedMs = 45;
  const seconds = fuel / cruiseBurnKgS;
  return (seconds * cruiseSpeedMs) / 1000;
}
