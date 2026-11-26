// Serac Patrol — runway layout: main strip, glacier strip, hut refuel strip.
// All strips are placed from terrain.heightAt so they sit on the ground the
// terrain generator actually built (no hand-tuned heights to drift).
import * as THREE from 'three';

function stripMesh(length, width, color, name) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.4, length),
    new THREE.MeshStandardMaterial({ color, roughness: 0.9, flatShading: true }),
  );
  mesh.receiveShadow = true;
  mesh.name = name;
  return mesh;
}

function marking(length, width, color) {
  return new THREE.Mesh(
    new THREE.BoxGeometry(width, 0.12, length),
    new THREE.MeshBasicMaterial({ color }),
  );
}

export function createRunwayLayout(scene, terrain) {
  const group = new THREE.Group();
  group.name = 'runway-layout';
  const heightAt = terrain.heightAt;

  // --- Main runway: flat bowl near the origin, heading ~0 (north, -z) ------
  const runwayElevation = heightAt(0, 0);
  const runway = {
    center: { x: 0, z: 0 },
    heading: 0,
    length: 800,
    width: 30,
    elevation: runwayElevation,
  };
  const strip = stripMesh(runway.length, runway.width, 0x2e3138, 'main-runway');
  strip.position.set(0, runwayElevation + 0.2, 0);
  group.add(strip);

  // Centreline dashes (one height per dash: the ground rises toward the
  // runway ends, so a single runway-elevation height buries the outer ones).
  for (let z = -360; z <= 360; z += 60) {
    const dash = marking(24, 1.6, 0xffffff);
    dash.position.set(0, heightAt(0, z) + 0.45, z);
    group.add(dash);
  }
  // Threshold bars at both ends.
  for (const zEnd of [-385, 385]) {
    for (let x = -11; x <= 11; x += 5.5) {
      const bar = marking(18, 2.2, 0xffffff);
      bar.position.set(x, heightAt(x, zEnd) + 0.45, zEnd);
      group.add(bar);
    }
  }
  // Edge lines.
  for (const x of [-13.5, 13.5]) {
    const edge = marking(780, 0.8, 0xf2f2f2);
    edge.position.set(x, runwayElevation + 0.45, 0);
    group.add(edge);
  }
  // Runway edge lights: warm emissive beads so the strip reads at dusk/night.
  // Seated on the real ground (heightAt), not runway elevation: the ground
  // rises ~30-50 m toward the strip ends and elevation-seated beads were buried.
  const edgeLightMat = new THREE.MeshBasicMaterial({ color: 0xfff2c0 });
  for (let z = -380; z <= 380; z += 76) {
    for (const x of [-14.5, 14.5]) {
      const bead = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), edgeLightMat);
      bead.position.set(x, heightAt(x, z) + 1.0, z);
      group.add(bead);
    }
  }

  // Approach light bar: emissive spheres on the southern (+z) approach.
  // Large (r=1.8) so they read at 300 m through storm fog.
  const approachLights = [];
  const approachMat = new THREE.MeshBasicMaterial({ color: 0xffe9a8 });
  for (let i = 0; i < 5; i++) {
    const light = new THREE.Mesh(new THREE.SphereGeometry(1.8, 10, 8), approachMat);
    const z = 430 + i * 45;
    light.position.set(0, heightAt(0, z) + 1.6, z);
    group.add(light);
    approachLights.push(light);
  }
  // Small approach masts under the outer lights.
  const mastMat = new THREE.MeshStandardMaterial({ color: 0x555a60, roughness: 0.8 });
  for (let i = 2; i < 5; i++) {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 2.4, 6), mastMat);
    mast.position.set(0, heightAt(0, 430 + i * 45) + 1.2, 430 + i * 45);
    group.add(mast);
  }

  // --- Beacon rings: pulsing emissive tori at both runway ends -------------
  // Raised on short masts and tilted ~20° toward the approach, so from a
  // low approach they read as circles instead of edge-on lines.
  const beaconRings = [];
  const beaconMat = new THREE.MeshStandardMaterial({
    color: 0xff5533,
    emissive: 0xff3300,
    emissiveIntensity: 3,
    roughness: 0.4,
  });
  for (const zEnd of [-430, 430]) {
    const groundY = heightAt(0, zEnd);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.55, 7, 6), mastMat);
    mast.position.set(0, groundY + 3.5, zEnd);
    group.add(mast);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(9, 0.9, 8, 28), beaconMat.clone());
    ring.position.set(0, groundY + 9, zEnd);
    // Flat (rotation.x = PI/2) reads edge-on from the approach; tilt 20°
    // toward the incoming aircraft: south ring leans toward +z, north toward -z.
    ring.rotation.x = Math.PI / 2 + (zEnd > 0 ? -0.35 : 0.35);
    group.add(ring);
    beaconRings.push(ring);
  }

  // --- Sloped glacier landing strip ----------------------------------------
  const g = terrain.glacierCenter;
  const glacierCenter = { x: g.x, z: -1050 };
  const hNorth = heightAt(glacierCenter.x, glacierCenter.z - 250);
  const hSouth = heightAt(glacierCenter.x, glacierCenter.z + 250);
  const glacierStrip = {
    center: { ...glacierCenter },
    heading: 0,
    length: 500,
    width: 20,
    elevation: (hNorth + hSouth) / 2,
    slope: Math.atan2(hNorth - hSouth, 500),
  };
  const gStrip = stripMesh(glacierStrip.length, glacierStrip.width, 0xbfd9e8, 'glacier-strip');
  gStrip.position.set(glacierCenter.x, glacierStrip.elevation + 0.4, glacierCenter.z);
  // Tilt to follow the glacier slope (nose-up toward the north end).
  gStrip.rotation.x = glacierStrip.slope;
  group.add(gStrip);
  // Orange edge markers so the pale strip reads against the ice.
  const markerMat = new THREE.MeshBasicMaterial({ color: 0xff7722 });
  for (let z = -200; z <= 200; z += 100) {
    for (const x of [-11, 11]) {
      const marker = new THREE.Mesh(new THREE.SphereGeometry(0.9, 8, 6), markerMat);
      const zz = glacierCenter.z + z;
      marker.position.set(glacierCenter.x + x, heightAt(glacierCenter.x + x, zz) + 1.0, zz);
      group.add(marker);
    }
  }

  // --- Hut refuel strip: short dirt strip beside the eastern hut ------------
  const hutCenter = { x: 420, z: -420 };
  const hutStrip = {
    center: { ...hutCenter },
    heading: 0,
    length: 220,
    width: 16,
    elevation: heightAt(hutCenter.x, hutCenter.z),
  };
  const hStrip = stripMesh(hutStrip.length, hutStrip.width, 0x8a6f4d, 'hut-strip');
  hStrip.position.set(hutCenter.x, hutStrip.elevation + 0.3, hutCenter.z);
  group.add(hStrip);
  // Fuel drums beside the hut strip.
  const drumMat = new THREE.MeshStandardMaterial({ color: 0xc23b2a, roughness: 0.6, flatShading: true });
  for (let i = 0; i < 3; i++) {
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 2.2, 10), drumMat);
    drum.position.set(hutCenter.x + 12, hutStrip.elevation + 1.1, hutCenter.z + 60 + i * 3);
    drum.castShadow = true;
    group.add(drum);
  }

  scene.add(group);

  function update(dt, time) {
    const t = time !== undefined ? time : performance.now() / 1000;
    const pulse = 0.6 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2.4));
    for (const ring of beaconRings) {
      ring.material.emissiveIntensity = 1.2 + pulse;
      const s = 1 + 0.08 * Math.sin(t * 2.4);
      ring.scale.set(s, s, 1);
    }
    // Approach lights blink in sequence toward the runway.
    approachLights.forEach((light, i) => {
      const phase = (t * 1.5 + i * 0.2) % 1;
      light.scale.setScalar(phase < 0.25 ? 1.5 : 1);
    });
  }

  return { group, runway, glacierStrip, hutStrip, update };
}
