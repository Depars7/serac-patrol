// Serac Patrol — damage model. Plain math, no DOM, no three.js.
// Damage is 0..1 per part; effects are multiplicative factors so a damaged
// aircraft degrades gracefully instead of failing in one step.

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

const PARTS = ['engine', 'controls', 'skis', 'fuelLeak'];

// severity 0..1 impact on one part (or 'hull' = spread across all parts).
export function applyImpactDamage(state, severity, part) {
  if (!state) return state;
  const sev = clamp(typeof severity === 'number' ? severity : 0, 0, 1);
  if (sev <= 0) return state;
  if (!state.damage) state.damage = { engine: 0, controls: 0, skis: 0, fuelLeak: 0 };
  if (part === 'hull' || !part) {
    state.damage.engine = clamp(state.damage.engine + sev * 0.6, 0, 1);
    state.damage.controls = clamp(state.damage.controls + sev * 0.5, 0, 1);
    state.damage.skis = clamp(state.damage.skis + sev * 0.7, 0, 1);
    state.damage.fuelLeak = clamp(state.damage.fuelLeak + sev * 0.3, 0, 1);
  } else if (PARTS.includes(part)) {
    state.damage[part] = clamp(state.damage[part] + sev, 0, 1);
  }
  return state;
}

// Turbulence / rough-air wear: small continuous damage, scaled by severity.
export function applyTurbulenceDamage(state, dt, severity) {
  if (!state) return state;
  const step = clamp(typeof dt === 'number' ? dt : 1 / 60, 0, 0.05);
  const sev = clamp(typeof severity === 'number' ? severity : 0, 0, 1);
  if (sev <= 0 || step <= 0) return state;
  if (!state.damage) state.damage = { engine: 0, controls: 0, skis: 0, fuelLeak: 0 };
  // 0.002/s at severity 1: ~3 min of severe turbulence to reach 0.36.
  const rate = 0.002 * sev;
  state.damage.controls = clamp(state.damage.controls + rate * step, 0, 1);
  state.damage.engine = clamp(state.damage.engine + rate * 0.5 * step, 0, 1);
  return state;
}

// Factors consumed by aerodynamics and the fuel system. All 0..1 except leakRate.
export function damageEffects(state) {
  const d = (state && state.damage) || {};
  const engine = clamp(d.engine || 0, 0, 1);
  const controls = clamp(d.controls || 0, 0, 1);
  const skis = clamp(d.skis || 0, 0, 1);
  const fuelLeak = clamp(d.fuelLeak || 0, 0, 1);
  return {
    thrustFactor: clamp(1 - 0.7 * engine, 0.3, 1), // worst case: 30% thrust left
    controlFactor: clamp(1 - 0.6 * controls, 0.4, 1), // worst case: 40% authority
    leakRate: 0.05 * fuelLeak, // kg/s of fuel lost
    skiFactor: clamp(1 + 1.5 * skis, 1, 2.5), // damaged skis = more friction
  };
}
