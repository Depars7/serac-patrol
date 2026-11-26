// Serac Patrol — low-poly alpine terrain (procedural-gen skill method:
// generate into plain data first, then render; one seed reproduces one world).
import * as THREE from 'three';
import { createSeededRandom, valueNoise2D, fbm2D, ridged2D } from '../util/seededRandom.js';

export const TERRAIN_SIZE = 6000;
export const TERRAIN_SEGMENTS = 128;

const GLACIER_CENTER = { x: -650, z: -200 };
const LAKE_CENTER = { x: 950, z: 850 };
const LAKE_RADIUS = 260;
const RUNWAY_FLAT_HEIGHT = 18;

// Raw height field, before the flattening that carves the runway / lake /
// glacier floor. Pure function of (x, z, seed) so heightAt and the mesh agree.
function rawHeight(x, z, noise, ridgeNoise) {
  const r = Math.sqrt(x * x + z * z) / 3000; // 0 centre -> ~1.41 corners
  const mountain = 0.25 + 0.75 * Math.min(1, Math.max(0, (r - 0.15) / 0.85));
  const hills = fbm2D(noise, x * 0.00045 + 13.7, z * 0.00045 + 7.3, 4);
  const ridge = ridged2D(ridgeNoise, x * 0.00035 + 3.1, z * 0.00035 + 9.4, 4);
  let h = 30 + hills * 90 * mountain + Math.pow(ridge, 2.2) * 520 * mountain;
  // Glacier valley: a north-south trough centred on GLACIER_CENTER.x.
  const gv = Math.abs(x - GLACIER_CENTER.x);
  const valley = Math.exp(-(gv * gv) / (2 * 520 * 520));
  h = h * (1 - valley * 0.55) + 55 * valley;
  // Crevasse grooves: narrow dips across the valley floor.
  if (valley > 0.25) {
    const groove = Math.sin(z * 0.045 + fbm2D(noise, x * 0.002, z * 0.002, 2) * 4);
    if (groove > 0.86) h -= 9 * valley;
  }
  return h;
}

function smoothstep(edge0, edge1, t) {
  const u = Math.min(1, Math.max(0, (t - edge0) / (edge1 - edge0)));
  return u * u * (3 - 2 * u);
}

export function createTerrain(seed = 1337) {
  const rng = createSeededRandom(seed);
  const decorRng = rng.child(101); // decoration rolls never reshuffle layout
  const pineRng = rng.child(202);
  const hutRng = rng.child(303);
  const noise = valueNoise2D(seed);
  const ridgeNoise = valueNoise2D(seed ^ 0x51ab3c);
  const group = new THREE.Group();
  group.name = 'terrain';

  const size = TERRAIN_SIZE;
  const seg = TERRAIN_SEGMENTS;
  const half = size / 2;

  // --- Height grid (plain data first) -------------------------------------
  const heights = new Float32Array((seg + 1) * (seg + 1));
  function heightAt(x, z) {
    // Clamp to the terrain edge, then bilinear-interpolate the stored grid
    // so the lookup is exactly consistent with the displaced mesh.
    const cx = Math.min(half, Math.max(-half, x));
    const cz = Math.min(half, Math.max(-half, z));
    const gx = ((cx + half) / size) * seg;
    const gz = ((cz + half) / size) * seg;
    const ix = Math.min(seg - 1, Math.floor(gx));
    const iz = Math.min(seg - 1, Math.floor(gz));
    const fx = gx - ix;
    const fz = gz - iz;
    const a = heights[iz * (seg + 1) + ix];
    const b = heights[iz * (seg + 1) + ix + 1];
    const c = heights[(iz + 1) * (seg + 1) + ix];
    const d = heights[(iz + 1) * (seg + 1) + ix + 1];
    const top = a + (b - a) * fx;
    const bottom = c + (d - c) * fx;
    return top + (bottom - top) * fz;
  }

  for (let iz = 0; iz <= seg; iz++) {
    for (let ix = 0; ix <= seg; ix++) {
      const x = -half + (ix / seg) * size;
      const z = -half + (iz / seg) * size;
      let h = rawHeight(x, z, noise, ridgeNoise);
      // Flatten the runway bowl near the origin.
      const dRunway = Math.sqrt(x * x + z * z);
      // Bowl widened (was 280→620): the strip sits at 18 m but terrain
      // rose to ~47 m at z=±385, burying both strip ends underground.
      const flat = 1 - smoothstep(280, 950, dRunway);
      h = h * (1 - flat) + RUNWAY_FLAT_HEIGHT * flat;
      // Flatten the frozen lake basin.
      const dLake = Math.sqrt((x - LAKE_CENTER.x) ** 2 + (z - LAKE_CENTER.z) ** 2);
      const lakeFlat = 1 - smoothstep(LAKE_RADIUS * 0.7, LAKE_RADIUS * 1.4, dLake);
      h = h * (1 - lakeFlat) + 42 * lakeFlat;
      heights[iz * (seg + 1) + ix] = h;
    }
  }

  // --- Mesh with vertex colours -------------------------------------------
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colours = new Float32Array(pos.count * 3);
  const snow = new THREE.Color(0xf4f7fb);
  const snowShadow = new THREE.Color(0xcdd9ea);
  const rock = new THREE.Color(0x6b6258);
  const rockDark = new THREE.Color(0x4a443d);
  const ice = new THREE.Color(0x7fb8d8);
  const iceDeep = new THREE.Color(0x3f7ea8);
  const scree = new THREE.Color(0x8a7f70);
  const tmp = new THREE.Color();
  const step = size / seg;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const h = heightAt(x, z);
    pos.setY(i, h);
    // Slope from the stored grid (cheap central difference).
    const slope = Math.abs(heightAt(x + step, z) - h) + Math.abs(heightAt(x, z + step) - h);
    const steep = Math.min(1, slope / 26);
    const dLake = Math.sqrt((x - LAKE_CENTER.x) ** 2 + (z - LAKE_CENTER.z) ** 2);
    const dGlacier = Math.abs(x - GLACIER_CENTER.x);
    // Snow variation: two seeded fbm scales so flat snow stops reading as
    // paper cutouts — broad drifts plus finer patchiness.
    const snowVar = fbm2D(noise, x * 0.004 + 31.7, z * 0.004 + 17.3, 3) * 0.5 + 0.5;
    const snowFine = fbm2D(noise, x * 0.02 + 7.7, z * 0.02 + 3.1, 2) * 0.5 + 0.5;
    if (dLake < LAKE_RADIUS * 1.05) {
      tmp.copy(ice).lerp(iceDeep, 0.35);
    } else if (dGlacier < 480 && h < 130) {
      // Blue-shadowed glacier ice: fbm blotches (not sine bands — a plain
      // sin(z) term painted 140 m stripes that read as corrugated sheet),
      // darker again inside the fbm-warped crevasse grooves.
      const blotch = fbm2D(noise, x * 0.004 + 5.1, z * 0.004 + 11.7, 3) * 0.5 + 0.5;
      tmp.copy(ice).lerp(iceDeep, 0.2 + 0.45 * blotch + 0.1 * (snowFine - 0.5));
      const warp = fbm2D(noise, x * 0.002 + 2.3, z * 0.002 + 8.9, 2);
      const groove = Math.sin(z * 0.045 + warp * 4);
      if (groove > 0.86) tmp.lerp(iceDeep, 0.55);
    } else if (h > 260) {
      tmp.copy(snow).lerp(snowShadow, Math.min(1, steep * 0.5 + (1 - snowVar) * 0.3 + (1 - snowFine) * 0.12));
    } else if (steep > 0.55) {
      tmp.copy(rock).lerp(rockDark, steep * 0.6);
    } else if (h > 150) {
      tmp.copy(snow).lerp(scree, 0.45 + 0.2 * snowVar);
    } else {
      tmp.copy(scree).lerp(snow, 0.25);
    }
    colours[i * 3] = tmp.r;
    colours[i * 3 + 1] = tmp.g;
    colours[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geo.computeVertexNormals();
  const terrainMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.95,
    metalness: 0,
  });
  const terrainMesh = new THREE.Mesh(geo, terrainMat);
  terrainMesh.name = 'alpine-terrain';
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // --- Frozen lake disc ----------------------------------------------------
  const lakeY = heightAt(LAKE_CENTER.x, LAKE_CENTER.z) + 0.6;
  const lake = new THREE.Mesh(
    new THREE.CircleGeometry(LAKE_RADIUS, 40),
    new THREE.MeshStandardMaterial({ color: 0x9fd0e8, roughness: 0.25, metalness: 0.1, flatShading: true }),
  );
  lake.rotation.x = -Math.PI / 2;
  lake.position.set(LAKE_CENTER.x, lakeY, LAKE_CENTER.z);
  lake.receiveShadow = true;
  lake.name = 'frozen-lake';
  group.add(lake);
  // Pale ice cracks radiating across the lake.
  const crackMat = new THREE.MeshBasicMaterial({ color: 0xe8f4fa });
  for (let i = 0; i < 7; i++) {
    const crack = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, decorRng.range(60, 200)), crackMat);
    crack.position.set(
      LAKE_CENTER.x + decorRng.range(-140, 140),
      lakeY + 0.15,
      LAKE_CENTER.z + decorRng.range(-140, 140),
    );
    crack.rotation.y = decorRng.range(0, Math.PI);
    group.add(crack);
  }

  // --- Crevasse groove markers (dark slots across the glacier) -------------
  const crevasseMat = new THREE.MeshStandardMaterial({ color: 0x1d4e6e, roughness: 0.6, flatShading: true });
  for (let i = 0; i < 22; i++) {
    const z = -1400 + i * 130 + decorRng.range(-40, 40);
    const x = GLACIER_CENTER.x + decorRng.range(-260, 260);
    const crevasse = new THREE.Mesh(new THREE.BoxGeometry(decorRng.range(30, 130), 1.2, 7), crevasseMat);
    crevasse.position.set(x, heightAt(x, z) + 0.4, z);
    crevasse.rotation.y = decorRng.range(-0.25, 0.25);
    group.add(crevasse);
  }

  // --- Seracs: small tilted ice blocks scattered on the valley floor ------
  // (decor RNG only, so layout never reshuffles when a roll is added).
  const seracMat = new THREE.MeshStandardMaterial({ color: 0xdceef7, roughness: 0.55, flatShading: true });
  const seracMatBlue = new THREE.MeshStandardMaterial({ color: 0x9cc8e2, roughness: 0.55, flatShading: true });
  function addSerac(x, z, wMax, hMax) {
    const w = decorRng.range(3, wMax);
    const serac = new THREE.Mesh(
      new THREE.BoxGeometry(w, decorRng.range(4, hMax), w * decorRng.range(0.6, 1.1)),
      decorRng.next() < 0.5 ? seracMat : seracMatBlue,
    );
    serac.position.set(x, heightAt(x, z) + serac.geometry.parameters.height / 2 - 1, z);
    serac.rotation.set(decorRng.range(-0.22, 0.22), decorRng.range(0, Math.PI), decorRng.range(-0.22, 0.22));
    serac.castShadow = true;
    serac.name = 'serac';
    group.add(serac);
  }
  for (let i = 0; i < 44; i++) {
    addSerac(
      GLACIER_CENTER.x + decorRng.range(-380, 380),
      decorRng.range(-1500, 300),
      12, 15,
    );
  }
  // Serac fields: tight clusters of smaller blocks where the glacier
  // crowds the valley walls — lone scatter read as random dice; fields
  // read as icefall.
  for (let c = 0; c < 3; c++) {
    const cx = GLACIER_CENTER.x + decorRng.range(-320, 320);
    const cz = decorRng.range(-1300, 100);
    for (let j = 0; j < 5; j++) {
      addSerac(cx + decorRng.range(-28, 28), cz + decorRng.range(-28, 28), 6, 9);
    }
  }

  // --- Pine forests (instanced, two draw calls) ----------------------------
  const pineSpots = [];
  let guard = 0;
  while (pineSpots.length < 650 && guard++ < 8000) {
    const x = pineRng.range(-2800, 2800);
    const z = pineRng.range(-2800, 2800);
    const h = heightAt(x, z);
    if (h < 45 || h > 170) continue; // treeline band only
    if (Math.sqrt(x * x + z * z) < 480) continue; // keep the runway clear
    if (Math.sqrt((x - LAKE_CENTER.x) ** 2 + (z - LAKE_CENTER.z) ** 2) < LAKE_RADIUS + 80) continue;
    if (Math.abs(x - GLACIER_CENTER.x) < 420) continue; // no pines on the glacier
    pineSpots.push({ x, z, h, s: pineRng.range(0.7, 1.6) });
  }
  const dummy = new THREE.Object3D();
  const pineBase = new THREE.Color(0x1e4d2b);
  const pineTint = new THREE.Color();
  const foliage = new THREE.InstancedMesh(
    new THREE.ConeGeometry(3.2, 11, 6),
    new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
    pineSpots.length,
  );
  const snowCap = new THREE.InstancedMesh(
    new THREE.ConeGeometry(1.7, 3.6, 6),
    new THREE.MeshLambertMaterial({ color: 0xeef4fa, flatShading: true }),
    pineSpots.length,
  );
  const trunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.5, 0.7, 3, 5),
    new THREE.MeshLambertMaterial({ color: 0x5a4128, flatShading: true }),
    pineSpots.length,
  );
  pineSpots.forEach((p, i) => {
    dummy.position.set(p.x, p.h + 6.5 * p.s, p.z);
    dummy.scale.setScalar(p.s);
    dummy.rotation.y = pineRng.range(0, Math.PI * 2);
    dummy.updateMatrix();
    foliage.setMatrixAt(i, dummy.matrix);
    // Slight green variation per tree so the forest is not one flat black-green.
    pineTint.copy(pineBase).offsetHSL(0, 0, pineRng.range(-0.03, 0.04));
    foliage.setColorAt(i, pineTint);
    // White snow cap on the cone tip.
    dummy.position.set(p.x, p.h + 10.2 * p.s, p.z);
    dummy.updateMatrix();
    snowCap.setMatrixAt(i, dummy.matrix);
    dummy.position.set(p.x, p.h + 1.5 * p.s, p.z);
    dummy.updateMatrix();
    trunks.setMatrixAt(i, dummy.matrix);
  });
  if (foliage.instanceColor) foliage.instanceColor.needsUpdate = true;
  foliage.castShadow = true;
  foliage.name = 'pines';
  group.add(foliage);
  group.add(snowCap);
  group.add(trunks);

  // --- Huts (boxes + pyramid roofs) ---------------------------------------
  const hutMat = new THREE.MeshStandardMaterial({ color: 0x7a5230, roughness: 0.9, flatShading: true });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x8c2f26, roughness: 0.9, flatShading: true });
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xf4f7fb, roughness: 0.95, flatShading: true });
  const hutSpots = [
    { x: 180, z: 260 },
    { x: -240, z: 180 },
    { x: LAKE_CENTER.x - 320, z: LAKE_CENTER.z + 60 },
    { x: GLACIER_CENTER.x + 560, z: -900 },
    { x: 420, z: -420 },
  ];
  hutSpots.forEach((spot) => {
    const hut = new THREE.Group();
    const y = heightAt(spot.x, spot.z);
    const w = hutRng.range(7, 10);
    const walls = new THREE.Mesh(new THREE.BoxGeometry(w, 4.5, w * 0.8), hutMat);
    walls.position.y = 2.25;
    walls.castShadow = true;
    hut.add(walls);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(w * 0.78, 3.2, 4), roofMat);
    roof.position.y = 4.5 + 1.6;
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    hut.add(roof);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(w * 0.5, 1.0, 4), snowMat);
    cap.position.y = 4.5 + 2.9;
    cap.rotation.y = Math.PI / 4;
    hut.add(cap);
    hut.position.set(spot.x, y, spot.z);
    hut.rotation.y = hutRng.range(0, Math.PI * 2);
    hut.name = 'hut';
    group.add(hut);
  });

  return {
    group,
    heightAt,
    glacierCenter: { ...GLACIER_CENTER },
    lakeCenter: { ...LAKE_CENTER },
    seed,
  };
}
