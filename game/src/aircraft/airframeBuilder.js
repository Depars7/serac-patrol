// Serac Patrol — red ski-equipped patrol plane, built ONLY from three.js
// primitives (no loaded models). Forward is -z, up is +y, left is -x.
// Flight state contract: plain object { pos, heading, pitch, roll,
// throttle 0..1, airspeed, verticalSpeed, altitudeAGL, onGround,
// input { pitch, roll, yaw, throttle } each -1..1 }.
import * as THREE from 'three';

function box(w, h, d, color, roughness = 0.55) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.15, flatShading: true }),
  );
  mesh.castShadow = true;
  return mesh;
}

export function buildPatrolPlane() {
  const plane = new THREE.Group();
  plane.name = 'patrol-plane';

  const red = 0xc22e22;
  const redDark = 0x8e1f16;
  const white = 0xf2f0ea;
  const glass = 0x18242e;
  const metal = 0x9aa2a8;

  // --- Fuselage: cylinder along z, tapered nose + tail cones ---------------
  // Smooth-shaded (16 segments, flatShading off) ONLY here: 10-segment
  // flat shading read as a decagonal tube with hard ridges. Wings/tail
  // stay flat-shaded to keep the low-poly read.
  const fuselage = new THREE.Mesh(
    new THREE.CylinderGeometry(0.55, 0.42, 4.6, 16),
    new THREE.MeshStandardMaterial({ color: red, roughness: 0.5, metalness: 0.2, flatShading: false }),
  );
  fuselage.rotation.x = Math.PI / 2;
  fuselage.position.set(0, 0, 0.4);
  fuselage.castShadow = true;
  plane.add(fuselage);

  const nose = new THREE.Mesh(
    new THREE.ConeGeometry(0.55, 1.1, 16),
    new THREE.MeshStandardMaterial({ color: redDark, roughness: 0.5, metalness: 0.2, flatShading: false, emissive: 0x300a06, emissiveIntensity: 1 }),
  );
  nose.rotation.x = -Math.PI / 2; // point forward (-z)
  nose.position.set(0, 0, -2.45);
  nose.castShadow = true;
  plane.add(nose);

  // Rounded nose-cap over the spinner junction (scaled sphere). Kept
  // small (r 0.30, was 0.50): at 0.50 it subtended ~25° from the cockpit
  // eye 1.02 m behind it and filled the whole landing frame as a red dome.
  const noseCap = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 16, 12),
    new THREE.MeshStandardMaterial({ color: redDark, roughness: 0.5, metalness: 0.2, flatShading: false, emissive: 0x300a06, emissiveIntensity: 1 }),
  );
  noseCap.scale.set(1, 1, 0.7);
  noseCap.position.set(0, 0, -2.92);
  noseCap.castShadow = true;
  plane.add(noseCap);

  // --- Cowling detail (reads in cockpit view) ------------------------------
  // The cockpit eye sits 1.1 m behind the nose tip, so the cowling top is
  // the whole lower frame: a smooth cone read as a featureless red dome.
  // Panel seams, rivets, a pinstripe and a spinner give it built structure
  // without moving the eye (moving it back/up was tried: the fuselage top
  // took over the frame). Cone radius r(z) = 0.5 * (z + 3.0): every ring
  // below is sized to sit exactly on the cone surface at its z.
  const seamMat = new THREE.MeshStandardMaterial({ color: 0x5a1a12, roughness: 0.6, metalness: 0.2 });
  const pinstripeMat = new THREE.MeshStandardMaterial({ color: white, roughness: 0.5, metalness: 0.2 });
  for (const [z, r, tube, mat] of [
    [-2.0, 0.505, 0.012, pinstripeMat], // white trim ring
    [-2.15, 0.43, 0.018, seamMat], // cowling panel seam
    [-2.55, 0.23, 0.018, seamMat], // cowling panel seam
  ]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 8, 32), mat);
    ring.position.set(0, 0, z);
    plane.add(ring);
  }
  // Spinner backplate: metal ring where the nose-cap meets the prop.
  const backplate = new THREE.Mesh(
    new THREE.TorusGeometry(0.305, 0.03, 8, 32),
    new THREE.MeshStandardMaterial({ color: metal, roughness: 0.35, metalness: 0.7 }),
  );
  backplate.position.set(0, 0, -2.72);
  plane.add(backplate);
  // Longitudinal panel seams: thin cylinders hugging the cone slant
  // (half-angle 26.6 deg). Axis = (-sin t * 0.447, -cos t * 0.447, -0.894)
  // for a seam at surface angle t from the top; length 0.95 centred at
  // z=-2.4 keeps both ends within 0.02 of the cone surface.
  const seamDir = new THREE.Vector3();
  const seamQuat = new THREE.Quaternion();
  const upAxis = new THREE.Vector3(0, 1, 0);
  for (const deg of [-55, 0, 55]) {
    const t = (deg * Math.PI) / 180;
    seamDir.set(-Math.sin(t) * 0.447, -Math.cos(t) * 0.447, -0.894).normalize();
    seamQuat.setFromUnitVectors(upAxis, seamDir);
    const seam = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.95, 5), seamMat);
    seam.quaternion.copy(seamQuat);
    seam.position.set(0.3 * Math.sin(t), 0.3 * Math.cos(t), -2.4);
    plane.add(seam);
  }
  // Rivets along both seam rings (upper hemisphere only — the lower
  // cowling is below the cockpit frame). Offset 0.05 forward of the ring
  // so they sit on the cone, not inside the torus tube.
  const rivetMat = new THREE.MeshStandardMaterial({ color: 0x3a1210, roughness: 0.6, metalness: 0.3 });
  const rivetGeo = new THREE.SphereGeometry(0.02, 6, 5);
  for (const [z, r] of [[-2.2, 0.435], [-2.6, 0.235]]) {
    for (const deg of [-100, -60, -20, 20, 60, 100]) {
      const t = (deg * Math.PI) / 180;
      const rivet = new THREE.Mesh(rivetGeo, rivetMat);
      rivet.position.set((r + 0.005) * Math.sin(t), (r + 0.005) * Math.cos(t), z);
      plane.add(rivet);
    }
  }
  // Cooling-intake housings flanking the spinner on the nose-cap front.
  const intakeMat = new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.9, metalness: 0.1 });
  for (const x of [-0.16, 0.16]) {
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.1, 0.08), intakeMat);
    intake.position.set(x, -0.1, -3.06);
    plane.add(intake);
  }

  // Warm fill light on the nose so the red never goes pure black at dusk
  // (sun behind the plane + dark nose + no fill = black silhouette).
  // Mounted FORWARD of the nose tip at low intensity: an earlier version
  // sat inside the nose cone (z=-2.6, intensity 8) and blew the cowling
  // out into a giant white-hot ball in cockpit view.
  const noseLight = new THREE.PointLight(0xffc890, 0.9, 12, 2);
  noseLight.position.set(0, 0.3, -4.3); // clear of the spinner tip (-3.45)
  plane.add(noseLight);

  const tailCone = new THREE.Mesh(
    new THREE.ConeGeometry(0.42, 1.6, 16),
    new THREE.MeshStandardMaterial({ color: red, roughness: 0.5, metalness: 0.2, flatShading: false }),
  );
  tailCone.rotation.x = Math.PI / 2; // point aft (+z)
  tailCone.position.set(0, 0.08, 3.4);
  tailCone.castShadow = true;
  plane.add(tailCone);

  // White cheatline stripe along the fuselage sides.
  for (const x of [-0.52, 0.52]) {
    const stripe = box(0.06, 0.22, 4.2, white, 0.6);
    stripe.position.set(x, -0.05, 0.4);
    plane.add(stripe);
  }

  // --- Cockpit: frame + dark glass ------------------------------------------
  const canopyFrame = box(0.9, 0.5, 1.5, redDark, 0.5);
  canopyFrame.material.emissive.setHex(0x300a06); // keep the cockpit red readable at dusk
  canopyFrame.position.set(0, 0.62, -0.9);
  plane.add(canopyFrame);
  const windshield = new THREE.Mesh(
    new THREE.BoxGeometry(0.78, 0.42, 0.08),
    new THREE.MeshStandardMaterial({ color: glass, roughness: 0.15, metalness: 0.6 }),
  );
  windshield.position.set(0, 0.66, -1.62);
  windshield.rotation.x = -0.35;
  plane.add(windshield);
  for (const x of [-0.42, 0.42]) {
    const sideGlass = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.38, 1.2),
      new THREE.MeshStandardMaterial({ color: glass, roughness: 0.15, metalness: 0.6 }),
    );
    sideGlass.position.set(x, 0.64, -0.9);
    plane.add(sideGlass);
  }

  // --- High wings + struts ---------------------------------------------------
  const wing = box(9.2, 0.14, 1.7, red, 0.5);
  wing.position.set(0, 0.78, -0.5);
  plane.add(wing);
  // Thin half-cylinder strip over the sharp box leading edge.
  const leadingEdge = new THREE.Mesh(
    // Half shell thetaStart PI/2..3PI/2 = the -z (forward) half; after the
    // z-rotation the axis lies along x and the bulge faces forward.
    new THREE.CylinderGeometry(0.09, 0.09, 9.2, 8, 1, false, Math.PI / 2, Math.PI),
    new THREE.MeshStandardMaterial({ color: red, roughness: 0.5, metalness: 0.2, flatShading: true }),
  );
  leadingEdge.rotation.z = Math.PI / 2; // axis along x
  leadingEdge.position.set(0, 0.78, -1.35);
  leadingEdge.castShadow = true;
  plane.add(leadingEdge);
  const wingTipL = box(0.5, 0.16, 1.7, white, 0.5);
  wingTipL.position.set(-4.4, 0.78, -0.5);
  plane.add(wingTipL);
  const wingTipR = box(0.5, 0.16, 1.7, white, 0.5);
  wingTipR.position.set(4.4, 0.78, -0.5);
  plane.add(wingTipR);
  for (const x of [-1.6, 1.6]) {
    const strut = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 1.15, 6),
      new THREE.MeshStandardMaterial({ color: metal, roughness: 0.4, metalness: 0.6 }),
    );
    strut.position.set(x, 0.28, -0.5);
    strut.rotation.z = x > 0 ? 0.5 : -0.5;
    plane.add(strut);
  }

  // --- Ailerons (separate meshes, hinged at the wing trailing edge) ---------
  const aileronGeo = new THREE.BoxGeometry(2.6, 0.09, 0.55);
  const aileronMat = new THREE.MeshStandardMaterial({ color: white, roughness: 0.5, metalness: 0.15, flatShading: true });
  const aileronL = new THREE.Mesh(aileronGeo, aileronMat);
  aileronL.position.set(-3.0, 0.78, 0.62);
  aileronL.castShadow = true;
  const aileronR = new THREE.Mesh(aileronGeo, aileronMat);
  aileronR.position.set(3.0, 0.78, 0.62);
  aileronR.castShadow = true;
  plane.add(aileronL);
  plane.add(aileronR);

  // --- Tail: horizontal stabiliser + elevator, vertical fin + rudder --------
  const stabiliser = box(3.2, 0.1, 1.0, red, 0.5);
  stabiliser.position.set(0, 0.18, 3.9);
  plane.add(stabiliser);
  const elevator = new THREE.Mesh(
    new THREE.BoxGeometry(3.2, 0.08, 0.45),
    new THREE.MeshStandardMaterial({ color: white, roughness: 0.5, metalness: 0.15, flatShading: true }),
  );
  elevator.position.set(0, 0.18, 4.55);
  elevator.castShadow = true;
  plane.add(elevator);

  const fin = box(0.12, 1.5, 1.3, red, 0.5);
  fin.position.set(0, 0.85, 3.9);
  plane.add(fin);
  const rudder = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 1.4, 0.5),
    new THREE.MeshStandardMaterial({ color: white, roughness: 0.5, metalness: 0.15, flatShading: true }),
  );
  rudder.position.set(0, 0.82, 4.7);
  rudder.castShadow = true;
  plane.add(rudder);

  // --- Skis + struts ---------------------------------------------------------
  const skiGeo = new THREE.BoxGeometry(0.55, 0.12, 2.6);
  const skiMat = new THREE.MeshStandardMaterial({ color: metal, roughness: 0.35, metalness: 0.7, flatShading: true });
  for (const x of [-0.85, 0.85]) {
    const ski = new THREE.Mesh(skiGeo, skiMat);
    ski.position.set(x, -1.15, 0.1);
    ski.castShadow = true;
    plane.add(ski);
    // Upturned ski tip.
    const tip = box(0.55, 0.1, 0.6, metal, 0.35);
    tip.position.set(x, -1.05, -1.35);
    tip.rotation.x = -0.45;
    plane.add(tip);
    // Two struts from fuselage belly to each ski.
    for (const z of [-0.6, 0.7]) {
      const strut = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.06, 0.95, 6),
        new THREE.MeshStandardMaterial({ color: redDark, roughness: 0.5, metalness: 0.3 }),
      );
      strut.position.set(x, -0.7, z);
      strut.rotation.z = x > 0 ? 0.35 : -0.35;
      plane.add(strut);
    }
  }

  // --- Propeller (spins around the forward axis) -----------------------------
  const propeller = new THREE.Group();
  propeller.position.set(0, 0, -3.05);
  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.16, 0.16, 0.3, 8),
    new THREE.MeshStandardMaterial({ color: metal, roughness: 0.3, metalness: 0.7 }),
  );
  hub.rotation.x = Math.PI / 2;
  propeller.add(hub);
  const bladeGeo = new THREE.BoxGeometry(0.22, 1.9, 0.07);
  const bladeMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.4, metalness: 0.3, flatShading: true });
  const bladeA = new THREE.Mesh(bladeGeo, bladeMat);
  bladeA.castShadow = true;
  const bladeB = new THREE.Mesh(bladeGeo, bladeMat);
  bladeB.rotation.z = Math.PI / 2;
  bladeB.castShadow = true;
  propeller.add(bladeA);
  propeller.add(bladeB);
  // Spinner cone: the hub alone sat inside the nose-cap and never read
  // from the cockpit. A metal cone protruding to z=-3.45 puts a real
  // spinner tip at the centre of the cowling in cockpit view.
  const spinner = new THREE.Mesh(
    new THREE.ConeGeometry(0.17, 0.4, 12),
    new THREE.MeshStandardMaterial({ color: metal, roughness: 0.3, metalness: 0.7 }),
  );
  spinner.rotation.x = -Math.PI / 2; // point forward (-z)
  spinner.position.set(0, 0, -0.2);
  propeller.add(spinner);
  const spinnerTip = new THREE.Mesh(
    new THREE.ConeGeometry(0.06, 0.12, 8),
    new THREE.MeshStandardMaterial({ color: red, roughness: 0.5, metalness: 0.2 }),
  );
  spinnerTip.rotation.x = -Math.PI / 2;
  spinnerTip.position.set(0, 0, -0.42);
  propeller.add(spinnerTip);
  // Faint translucent disc so the spinning prop reads from behind instead
  // of the plane looking like an engineless glider.
  const propDisc = new THREE.Mesh(
    new THREE.CircleGeometry(0.98, 24),
    new THREE.MeshBasicMaterial({ color: 0xd8d8d8, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }),
  );
  propDisc.position.set(0, 0, -0.06);
  propeller.add(propDisc);
  // Cockpit-only prop blur: the blades hide in cockpit view (a black slab
  // 1.1 m from the eye) and the full disc read as a pale circle spanning
  // the frame, so the cockpit gets an annulus instead — centre clear over
  // the spinner, outer band faint — plus two yellow tip arcs. Shown only
  // in cockpit view (renderFrame toggles it); the chase view keeps disc +
  // blades. Spins with the propeller group, so the arcs sit at the frozen
  // prop angle in ?shot= mode.
  const propBlur = new THREE.Group();
  const blurRing = new THREE.Mesh(
    new THREE.RingGeometry(0.75, 0.98, 32),
    new THREE.MeshBasicMaterial({ color: 0x999999, transparent: true, opacity: 0.035, side: THREE.DoubleSide, depthWrite: false }),
  );
  blurRing.position.set(0, 0, -0.06);
  propBlur.add(blurRing);
  for (const rz of [0, Math.PI]) {
    const arc = new THREE.Mesh(
      new THREE.TorusGeometry(0.86, 0.018, 6, 12, 0.5),
      new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.35, depthWrite: false }),
    );
    arc.position.set(0, 0, -0.06);
    arc.rotation.z = rz;
    propBlur.add(arc);
  }
  propeller.add(propBlur);
  // Yellow blade tips for visibility (widened so they read at distance).
  for (const blade of [bladeA, bladeB]) {
    for (const y of [-0.8, 0.8]) {
      const tip = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.3, 0.08),
        new THREE.MeshStandardMaterial({ color: 0xffd23f, roughness: 0.5 }),
      );
      tip.position.set(0, y, 0);
      blade.add(tip);
    }
  }
  plane.add(propeller);

  // --- Nav lights: left red (port, -x), right green (+x), tail white -------
  // r=0.22 (was 0.09, sub-pixel/invisible at shot distance), emissive 4.
  function navLight(color, x, y, z) {
    const light = new THREE.Mesh(
      new THREE.SphereGeometry(0.22, 8, 6),
      new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 4 }),
    );
    light.position.set(x, y, z);
    plane.add(light);
    return light;
  }
  const navLeft = navLight(0xff2222, -4.62, 0.78, -0.5);
  const navRight = navLight(0x22ff44, 4.62, 0.78, -0.5);
  const navTail = navLight(0xffffff, 0, 0.2, 4.25);

  plane.userData.propeller = propeller;
  plane.userData.propBlades = [bladeA, bladeB]; // blades hide in cockpit view; hub stays
  plane.userData.propDisc = propDisc; // disc hides in cockpit view too
  plane.userData.propBlur = propBlur; // annulus + tip arcs: cockpit view only
  plane.userData.ailerons = [aileronL, aileronR];
  plane.userData.elevator = elevator;
  plane.userData.rudder = rudder;
  plane.userData.navLights = { left: navLeft, right: navRight, tail: navTail };
  plane.userData._blinkTime = 0;
  return plane;
}

export function updateAircraftVisual(plane, flightState, dt) {
  const safeDt = Math.min(Math.max(dt || 0, 0), 0.1);
  const state = flightState || {};
  const input = state.input || {};
  const throttle = Math.min(1, Math.max(0, state.throttle ?? 0));
  const ud = plane.userData;

  // Propeller spins faster with throttle; keeps a slow idle windmill at 0.
  if (ud.propeller) {
    ud.propeller.rotation.z += safeDt * (2 + throttle * 55);
  }
  // Ailerons deflect opposite each other with roll input (hinge = x axis).
  if (ud.ailerons && ud.ailerons.length === 2) {
    const roll = input.roll || 0;
    ud.ailerons[0].rotation.x = roll * 0.45;
    ud.ailerons[1].rotation.x = -roll * 0.45;
  }
  // Elevator follows pitch input; rudder follows yaw input.
  if (ud.elevator) ud.elevator.rotation.x = -(input.pitch || 0) * 0.4;
  if (ud.rudder) ud.rudder.rotation.y = (input.yaw || 0) * 0.45;

  // Tail strobe: short double-blink each second; wingtip lights stay on.
  ud._blinkTime = (ud._blinkTime || 0) + safeDt;
  const phase = ud._blinkTime % 1;
  const strobeOn = phase < 0.08 || (phase > 0.16 && phase < 0.24);
  if (ud.navLights) {
    ud.navLights.tail.visible = strobeOn;
    if (ud.navLights.tail.material) {
      ud.navLights.tail.material.emissiveIntensity = strobeOn ? 4 : 0.2;
    }
  }
}
