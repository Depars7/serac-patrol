// Serac Patrol — pilot input: keyboard + pointer-drag steering.
// Original code written for this project. Named actions over raw keys (input-systems
// skill): gameplay reads `axes` + buffered discrete actions; bindings are data in
// KEY_BINDINGS so they can be remapped later. Discrete presses are buffered by
// WALL-CLOCK time (1 s) and consumed exactly once. Wall clock matters: the sim
// loop (and its game-time clock) freezes while paused, so a game-time buffer
// would hold a pause press forever and re-pause the next mission. A 1 s wall
// window still covers a 3 fps frame gap, and anything pressed while paused
// has expired long before resume. Assist mode auto-coordinates
// turns and gently auto-levels when the stick is centred.

const KEY_BINDINGS = {
  // Note: W/S stay on pitch (WASD pitch+roll scheme); throttle is Shift/Ctrl.
  // Both cannot share W/S, so the unambiguous split is pitch on W/S, throttle
  // on Shift/Ctrl — documented in the final report for the coordinator.
  pitchUp: ['ArrowUp', 'KeyW'],
  pitchDown: ['ArrowDown', 'KeyS'],
  rollLeft: ['ArrowLeft', 'KeyA'],
  rollRight: ['ArrowRight', 'KeyD'],
  rudderLeft: ['KeyQ'],
  rudderRight: ['KeyE'],
  throttleUp: ['ShiftLeft', 'ShiftRight'],
  throttleDown: ['ControlLeft', 'ControlRight'],
  flaps: ['KeyF'],
  brakes: ['KeyB'],
  drop: ['Space'],
  view: ['KeyC'],
  pause: ['KeyP', 'Escape'],
  restart: ['KeyR'],
  mute: ['KeyM'],
  help: ['KeyH'],
  mouseFly: ['KeyV'],
};

const GAME_KEYS = new Set(Object.values(KEY_BINDINGS).flat());

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

export function createPilotInput(canvasElement) {
  const axes = { pitch: 0, roll: 0, yaw: 0, throttle: 0.35 };
  let assist = true;
  let mouseFly = false;
  let disposed = false;

  const held = new Set(); // physical codes currently down
  const buffer = new Map(); // action -> performance.now() of latest press (ms)
  const BUFFER_WINDOW_MS = 1000;

  // Pointer-drag steering state.
  let dragging = false;
  let dragDX = 0, dragDY = 0; // accumulated drag offsets, decayed in update()
  let lastPX = 0, lastPY = 0;

  function actionForCode(code) {
    for (const [action, codes] of Object.entries(KEY_BINDINGS)) {
      if (codes.includes(code)) return action;
    }
    return null;
  }

  function onKeyDown(e) {
    if (disposed) return;
    if (!GAME_KEYS.has(e.code)) return;
    // Don't hijack typing in a text field.
    const tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    if (e.repeat) return; // ignore key repeat: edge actions fire once
    held.add(e.code);
    const action = actionForCode(e.code);
    if (action) buffer.set(action, performance.now());
  }

  function onKeyUp(e) {
    held.delete(e.code);
  }

  function onBlur() {
    held.clear();
    dragging = false;
  }

  function onPointerDown(e) {
    if (disposed || !canvasElement) return;
    if (e.button === 1) { // middle button toggles mouse flying
      e.preventDefault();
      mouseFly = !mouseFly;
      return;
    }
    if (e.button !== 0) return;
    dragging = true;
    lastPX = e.clientX; lastPY = e.clientY;
    if (canvasElement.setPointerCapture) {
      try { canvasElement.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  }

  function onPointerMove(e) {
    if (!dragging) return;
    dragDX += e.clientX - lastPX;
    dragDY += e.clientY - lastPY;
    lastPX = e.clientX; lastPY = e.clientY;
  }

  function onPointerUp() {
    dragging = false;
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  if (canvasElement) {
    canvasElement.addEventListener('pointerdown', onPointerDown);
    canvasElement.addEventListener('pointermove', onPointerMove);
    canvasElement.addEventListener('pointerup', onPointerUp);
    canvasElement.addEventListener('pointercancel', onPointerUp);
    canvasElement.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  function isHeld(action) {
    const codes = KEY_BINDINGS[action] || [];
    return codes.some((c) => held.has(c));
  }

  // W/S are pitch (WASD scheme); Shift/Ctrl move the throttle.
  // Pitch sign: axes.pitch > 0 is nose UP (the flight model rotates nose-up
  // on positive pitch, and the assist auto-rotate pushes positive). So W /
  // ArrowUp (pitchUp) must give +1 and S / ArrowDown (pitchDown) -1.
  function update(dt) {
    if (disposed) return;
    // Restart pressed: drop the old mission's stick + throttle NOW, before the
    // sim consumes the action and starts the next mission — otherwise the new
    // mission inherits the old throttle (H3, in-flight R path; the pause-menu
    // Restart button path needs input.resetFlightInputs() in startMission).
    if (actionPressed('restart')) resetStickAndThrottle();

    const key = (a) => (isHeld(a) ? 1 : 0);
    let pitchIn = key('pitchUp') - key('pitchDown');
    let rollIn = key('rollRight') - key('rollLeft');
    let yawIn = key('rudderRight') - key('rudderLeft');

    // Mouse flying: drag steers pitch/roll (only when enabled or while dragging
    // with the toggle on). Drag offsets decay so the stick recentres on release.
    if (mouseFly && canvasElement) {
      const w = canvasElement.clientWidth || 800;
      const h = canvasElement.clientHeight || 600;
      rollIn += clamp(dragDX / (w * 0.25), -1, 1);
      // Drag down = stick forward = nose down (same sense as S, opposite of W).
      pitchIn -= clamp(dragDY / (h * 0.25), -1, 1);
      dragDX *= Math.exp(-3 * (dt || 0.016));
      dragDY *= Math.exp(-3 * (dt || 0.016));
      if (Math.abs(dragDX) < 0.5) dragDX = 0;
      if (Math.abs(dragDY) < 0.5) dragDY = 0;
    } else {
      dragDX = 0; dragDY = 0;
    }

    pitchIn = clamp(pitchIn, -1, 1);
    rollIn = clamp(rollIn, -1, 1);

    // Throttle: Shift up, Ctrl down (hold to move, springs back to held value).
    let thrTarget = axes.throttle;
    if (isHeld('throttleUp')) thrTarget += 0.55 * (dt || 0.016);
    if (isHeld('throttleDown')) thrTarget -= 0.55 * (dt || 0.016);
    axes.throttle = clamp(thrTarget, 0, 1);

    // Assist: coordinated turns (yaw follows roll) + gentle auto-level when the
    // stick is centred. The pilot's own yaw input always wins.
    if (assist) {
      if (yawIn === 0) yawIn = clamp(rollIn * 0.45, -1, 1);
      if (rollIn === 0) rollIn = clamp(-axes.roll * 0.6, -1, 1) * 0.35;
      if (pitchIn === 0) pitchIn = clamp(-axes.pitch * 0.6, -1, 1) * 0.35;
    }

    // Smooth the axes toward the target (exponential, frame-rate independent)
    // so keyboard input feels like a stick, not a switch.
    const rate = 7;
    const t = 1 - Math.exp(-rate * (dt || 0.016));
    axes.pitch += (clamp(pitchIn, -1, 1) - axes.pitch) * t;
    axes.roll += (clamp(rollIn, -1, 1) - axes.roll) * t;
    axes.yaw += (clamp(yawIn, -1, 1) - axes.yaw) * t;
  }

  function actionPressed(name) {
    const at = buffer.get(name);
    return at != null && performance.now() - at <= BUFFER_WINDOW_MS;
  }

  function consumeAction(name) {
    if (!actionPressed(name)) return false;
    buffer.delete(name);
    return true;
  }

  // Drop one buffered action without consuming it (e.g. a stale pause press).
  function clearAction(name) {
    buffer.delete(name);
  }

  // Drop every buffered action. Call on resume / mission start so a press made
  // while paused can never fire into the next mission.
  function clearBufferedActions() {
    buffer.clear();
  }

  // Stick + throttle back to a parked state. Does NOT clear the action buffer:
  // update() calls this when it sees a restart press, and the sim still has
  // to consume that restart action in the same step.
  function resetStickAndThrottle() {
    axes.pitch = 0;
    axes.roll = 0;
    axes.yaw = 0;
    axes.throttle = 0;
    dragDX = 0;
    dragDY = 0;
  }

  // Full input reset for a mission (re)start: parked stick/throttle plus no
  // stale held keys or buffered actions from the previous mission.
  function resetFlightInputs() {
    resetStickAndThrottle();
    buffer.clear();
    held.clear();
  }

  function setAssist(value) {
    assist = !!value;
  }

  function dispose() {
    disposed = true;
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
    if (canvasElement) {
      canvasElement.removeEventListener('pointerdown', onPointerDown);
      canvasElement.removeEventListener('pointermove', onPointerMove);
      canvasElement.removeEventListener('pointerup', onPointerUp);
      canvasElement.removeEventListener('pointercancel', onPointerUp);
    }
    buffer.clear();
    held.clear();
  }

  return {
    axes,
    actionPressed,
    consumeAction,
    clearAction,
    clearBufferedActions,
    resetFlightInputs,
    setAssist,
    get assist() { return assist; },
    get mouseFly() { return mouseFly; },
    set mouseFly(v) { mouseFly = !!v; },
    update,
    dispose,
  };
}
