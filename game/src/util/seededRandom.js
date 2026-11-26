// Serac Patrol — seeded randomness + value noise (own implementation).
// Determinism rule (procedural-gen skill): one seeded stream per system,
// derived child seeds so adding a decoration roll never reshuffles layout.

export function createSeededRandom(seed) {
  // mulberry32-style PRNG, written from the algorithm's public description.
  // State is a single 32-bit word; the sequence is fully determined by seed.
  let state = (seed >>> 0) || 0x9e3779b9;
  function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  return {
    next,
    range(a, b) {
      return a + (b - a) * next();
    },
    pick(arr) {
      if (!arr || arr.length === 0) return undefined;
      return arr[Math.floor(next() * arr.length)];
    },
    // Derive an independent child stream (layout vs decoration vs weather).
    child(salt) {
      return createSeededRandom((seed ^ Math.imul(salt | 0, 0x9e3779b1)) >>> 0);
    },
  };
}

function hash2(ix, iz, seed) {
  // Integer lattice hash -> [0, 1). Same (ix, iz, seed) always gives same value.
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 974634211);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

// valueNoise2D(seed) -> noise(x, y) in roughly [-1, 1].
// Bilinear interpolation of hashed lattice values with a smoothstep fade.
// Coordinates are scaled by the caller (never raw integer tiles, which are
// flat in gradient noise and correlated here too).
export function valueNoise2D(seed) {
  const s = seed | 0;
  function noise(x, y) {
    const ix = Math.floor(x);
    const iz = Math.floor(y);
    const fx = x - ix;
    const fz = zOf(y, iz);
    const ux = smooth(fx);
    const uz = smooth(fz);
    const a = hash2(ix, iz, s);
    const b = hash2(ix + 1, iz, s);
    const c = hash2(ix, iz + 1, s);
    const d = hash2(ix + 1, iz + 1, s);
    const top = a + (b - a) * ux;
    const bottom = c + (d - c) * ux;
    return (top + (bottom - top) * uz) * 2 - 1;
  }
  return noise;
}

function zOf(y, iz) {
  return y - iz;
}

// Fractal Brownian motion over a value-noise field, normalised to [-1, 1]
// by the summed amplitude so octaves cannot push the result out of range.
export function fbm2D(noise, x, y, octaves = 4, lacunarity = 2, gain = 0.5) {
  let amp = 1;
  let freq = 1;
  let sum = 0;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise(x * freq, y * freq);
    norm += amp;
    amp *= gain;
    freq *= lacunarity;
  }
  return norm === 0 ? 0 : sum / norm;
}

// Ridged variant (1 - |fbm|) for sharp mountain crests.
export function ridged2D(noise, x, y, octaves = 4) {
  return 1 - Math.abs(fbm2D(noise, x, y, octaves));
}

export const createValueNoise2D = valueNoise2D;
