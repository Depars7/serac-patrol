// Serac Patrol — sky dome, sun / hemisphere rig and drifting clouds.
// Shader-free: the dome is a large sphere whose vertex colours form the
// gradient, recoloured per weather mode (materials-lighting skill: one
// directional key + hemisphere fill, intensities ~2-3 in r187).
import * as THREE from 'three';
import { createSeededRandom } from '../util/seededRandom.js';

const MODES = {
  golden: {
    sunColor: 0xffd9a0, sunIntensity: 2.8, sunPos: [-2600, 900, 1800],
    hemiSky: 0x9cc4e8, hemiGround: 0x8a7a68, hemiIntensity: 0.9,
    skyTop: 0x2f6fb8, skyBottom: 0xffd9a8,
    fogColor: 0xd8c4a8, fogDensity: 0.00008,
    cloudColor: 0xfff2e0, cloudOpacity: 0.95,
  },
  dusk: {
    sunColor: 0xff8a5c, sunIntensity: 1.9, sunPos: [-3200, 380, 1200],
    hemiSky: 0x7a6a9e, hemiGround: 0x4a3f38, hemiIntensity: 0.55,
    skyTop: 0x2a2a55, skyBottom: 0xff7a4d,
    fogColor: 0x8a5a6a, fogDensity: 0.00012,
    cloudColor: 0xe8a080, cloudOpacity: 0.9,
  },
  storm: {
    sunColor: 0xbfc8d0, sunIntensity: 1.1, sunPos: [-1200, 2200, 800],
    hemiSky: 0x8a94a0, hemiGround: 0x555550, hemiIntensity: 0.7,
    skyTop: 0x4a5058, skyBottom: 0x8a9098,
    fogColor: 0x7a828c, fogDensity: 0.003,
    cloudColor: 0x5a6068, cloudOpacity: 1.0,
  },
  night: {
    sunColor: 0x9ab8e8, sunIntensity: 0.5, sunPos: [1500, 1800, -2000],
    hemiSky: 0x1a2440, hemiGround: 0x0e0e14, hemiIntensity: 0.35,
    skyTop: 0x060a18, skyBottom: 0x1a2438,
    fogColor: 0x0a1020, fogDensity: 0.00016,
    cloudColor: 0x2a3450, cloudOpacity: 0.85,
  },
};

export function createSky(scene, seed = 1337) {
  const rng = createSeededRandom(seed ^ 0x5a11);
  let mode = 'golden';

  // --- Gradient dome (vertex colours, BackSide, fog-free) ------------------
  const domeGeo = new THREE.SphereGeometry(8500, 24, 16);
  const domePos = domeGeo.attributes.position;
  const domeColors = new Float32Array(domePos.count * 3);
  domeGeo.setAttribute('color', new THREE.BufferAttribute(domeColors, 3));
  const domeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.BackSide,
    fog: false,
    depthWrite: false,
  });
  const dome = new THREE.Mesh(domeGeo, domeMat);
  dome.name = 'sky-dome';
  scene.add(dome);

  // --- Lights ---------------------------------------------------------------
  const sun = new THREE.DirectionalLight(0xffd9a0, 2.8);
  sun.position.set(-2600, 900, 1800);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  // Shadow frustum covers the runway area; recenterSunOn() (below) moves
  // the light + target onto the plane — call it from the flight loop, the
  // frustum is NOT re-centred automatically.
  const cam = sun.shadow.camera;
  cam.near = 100;
  cam.far = 8000;
  cam.left = -1200;
  cam.right = 1200;
  cam.top = 1200;
  cam.bottom = -1200;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 2;
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new THREE.HemisphereLight(0x9cc4e8, 0x8a7a68, 0.9);
  scene.add(hemi);

  // --- Low-poly cloud puffs -------------------------------------------------
  // Two materials per cloud: bright tops, shadowed bottoms, so the puffs
  // read as lit volumes instead of flat paper cutouts; finer segments and
  // a different squash per puff break the cookie-cutter silhouette.
  const cloudMatTop = new THREE.MeshBasicMaterial({
    color: 0xfff6e8,
    transparent: true,
    opacity: 0.95,
  });
  const cloudMatBottom = new THREE.MeshBasicMaterial({
    color: 0xd8c4b8,
    transparent: true,
    opacity: 0.95,
  });
  const puffGeo = new THREE.SphereGeometry(1, 10, 7);
  const clouds = [];
  for (let i = 0; i < 26; i++) {
    const cloud = new THREE.Group();
    const puffs = 2 + Math.floor(rng.next() * 3);
    for (let j = 0; j < puffs; j++) {
      // Lower puffs are shadowed, upper puffs catch the sun.
      const puff = new THREE.Mesh(puffGeo, j === 0 ? cloudMatBottom : cloudMatTop);
      const s = rng.range(60, 150);
      puff.scale.set(s, s * rng.range(0.45, 0.75), s * rng.range(0.55, 0.85));
      puff.position.set(rng.range(-140, 140), rng.range(-12, 18), rng.range(-70, 70));
      cloud.add(puff);
    }
    cloud.position.set(
      rng.range(-3200, 3200),
      rng.range(420, 900),
      rng.range(-3200, 3200),
    );
    cloud.userData.speed = rng.range(4, 12);
    cloud.name = 'cloud';
    scene.add(cloud);
    clouds.push(cloud);
  }

  // --- Falling snow (storm/whiteout only) -----------------------------------
  // ~400 seeded points drifting down inside a 300 m box around the anchor
  // (recenterSnow); flakes wrap inside the box so the fall never runs out.
  const SNOW_COUNT = 400;
  const SNOW_BOX = 300;
  const snowGeo = new THREE.BufferGeometry();
  const snowPos = new Float32Array(SNOW_COUNT * 3);
  const snowFall = new Float32Array(SNOW_COUNT);
  for (let i = 0; i < SNOW_COUNT; i++) {
    snowPos[i * 3] = rng.range(-SNOW_BOX / 2, SNOW_BOX / 2);
    snowPos[i * 3 + 1] = rng.range(-SNOW_BOX / 2, SNOW_BOX / 2);
    snowPos[i * 3 + 2] = rng.range(-SNOW_BOX / 2, SNOW_BOX / 2);
    snowFall[i] = rng.range(5, 11);
  }
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snowMat = new THREE.PointsMaterial({
    color: 0xffffff, size: 1.5, transparent: true, opacity: 0.7, sizeAttenuation: true,
  });
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.name = 'snowfall';
  snow.visible = false;
  scene.add(snow);
  function recenterSnow(x, y, z) {
    snow.position.set(x || 0, y || 0, z || 0);
  }

  // --- Sun recentring ---------------------------------------------------------
  // Keep the stored sun direction/distance, move the whole rig onto the
  // plane so the ±1200 m shadow frustum follows the player instead of
  // staying centred on the origin.
  let sunBase = new THREE.Vector3(-2600, 900, 1800);
  function recenterSunOn(x, y, z) {
    sun.position.set(x + sunBase.x, y + sunBase.y, z + sunBase.z);
    sun.target.position.set(x, y, z);
    sun.target.updateMatrixWorld();
  }

  function paintDome(topHex, bottomHex) {
    const top = new THREE.Color(topHex);
    const bottom = new THREE.Color(bottomHex);
    const tmp = new THREE.Color();
    for (let i = 0; i < domePos.count; i++) {
      const y = domePos.getY(i) / 8500; // -1 .. 1
      const t = Math.min(1, Math.max(0, (y + 0.08) / 0.9));
      tmp.copy(bottom).lerp(top, t);
      domeColors[i * 3] = tmp.r;
      domeColors[i * 3 + 1] = tmp.g;
      domeColors[i * 3 + 2] = tmp.b;
    }
    domeGeo.attributes.color.needsUpdate = true;
  }

  function setWeatherMode(next) {
    if (!MODES[next]) return mode;
    mode = next;
    const m = MODES[next];
    sun.color.setHex(m.sunColor);
    sun.intensity = m.sunIntensity;
    sunBase.set(m.sunPos[0], m.sunPos[1], m.sunPos[2]);
    sun.position.set(m.sunPos[0], m.sunPos[1], m.sunPos[2]);
    hemi.color.setHex(m.hemiSky);
    hemi.groundColor.setHex(m.hemiGround);
    hemi.intensity = m.hemiIntensity;
    paintDome(m.skyTop, m.skyBottom);
    if (!scene.fog || !scene.fog.isFogExp2) {
      scene.fog = new THREE.FogExp2(m.fogColor, m.fogDensity);
    } else {
      scene.fog.color.setHex(m.fogColor);
      scene.fog.density = m.fogDensity;
    }
    scene.background = new THREE.Color(m.fogColor);
    cloudMatTop.color.setHex(m.cloudColor);
    cloudMatTop.opacity = m.cloudOpacity;
    cloudMatBottom.color.setHex(m.cloudColor).multiplyScalar(0.72);
    cloudMatBottom.opacity = m.cloudOpacity;
    snow.visible = next === 'storm';
    return mode;
  }

  function update(dt) {
    const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
    for (const cloud of clouds) {
      cloud.position.x += cloud.userData.speed * safeDt;
      if (cloud.position.x > 3400) cloud.position.x = -3400;
    }
    if (snow.visible) {
      const p = snowGeo.attributes.position;
      const half = SNOW_BOX / 2;
      for (let i = 0; i < SNOW_COUNT; i++) {
        let y = p.getY(i) - snowFall[i] * safeDt;
        if (y < -half) y += SNOW_BOX;
        let x = p.getX(i) + 2.5 * safeDt;
        if (x > half) x -= SNOW_BOX;
        p.setY(i, y);
        p.setX(i, x);
      }
      p.needsUpdate = true;
    }
    // Dome follows the camera horizontally so the horizon never runs out;
    // the flight/camera code owns the camera, so we only centre on origin
    // here and let the caller reparent if needed.
    dome.position.y = 0;
  }

  setWeatherMode('golden');
  return { setWeatherMode, update, sun, hemi, dome, clouds, snow, recenterSunOn, recenterSnow, get mode() { return mode; } };
}
