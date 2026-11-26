// Serac Patrol — head-up display (pure DOM/CSS, high contrast).
// Original code written for this project. No external assets or fonts.
// update(state, mission) is cheap: it only touches the DOM when a value changes.

const CSS = `
.sp-hud{position:absolute;inset:0;pointer-events:none;z-index:15;
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#fff;
  text-shadow:0 1px 3px rgba(0,0,0,.85),0 0 8px rgba(0,0,0,.6);user-select:none;-webkit-user-select:none}
.sp-hud .sp-big{position:absolute;top:12px;display:flex;gap:18px}
.sp-hud .sp-big-l{left:16px}.sp-hud .sp-big-r{right:16px;text-align:right}
.sp-hud .sp-read{line-height:1}
.sp-hud .sp-read .sp-k{font-size:11px;letter-spacing:.22em;color:#cfe6ff;opacity:.9}
.sp-hud .sp-read .sp-v{font-size:44px;font-weight:800;font-variant-numeric:tabular-nums;letter-spacing:.02em}
.sp-hud .sp-read .sp-u{font-size:12px;color:#cfe6ff;margin-left:4px}
.sp-hud .sp-objective{position:absolute;top:12px;left:50%;transform:translateX(-50%);
  text-align:center;max-width:44vw;background:rgba(0,0,0,.55);padding:6px 14px 7px;border-radius:8px;
  border:1px solid rgba(255,233,176,.25)}
.sp-hud .sp-objective .sp-obj-name{font-size:13px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#ffe9b0}
.sp-hud .sp-objective .sp-obj-text{font-size:13px;color:#fff;margin-top:2px;text-wrap:balance}
.sp-hud .sp-objective .sp-obj-dist{font-size:15px;font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums}
.sp-hud .sp-arrow{font-size:22px;line-height:1;color:#ffe9b0}
.sp-hud .sp-cross{position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px 0 0 -28px}
.sp-hud .sp-cross::before,.sp-hud .sp-cross::after{content:"";position:absolute;background:rgba(255,255,255,.9);box-shadow:0 0 4px rgba(0,0,0,.8)}
.sp-hud .sp-cross::before{left:50%;top:0;width:2px;height:100%;margin-left:-1px}
.sp-hud .sp-cross::after{top:50%;left:0;height:2px;width:100%;margin-top:-1px}
.sp-hud .sp-ring{position:absolute;left:50%;top:50%;width:96px;height:96px;margin:-48px 0 0 -48px;
  border:2px solid rgba(255,255,255,.55);border-radius:50%}
.sp-hud .sp-bars{position:absolute;left:16px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:14px;
  background:rgba(0,0,0,.45);padding:10px 12px;border-radius:8px;border:1px solid rgba(255,255,255,.18)}
.sp-hud .sp-bar-row{display:flex;align-items:center;gap:8px}
.sp-hud .sp-bar-row .sp-k{font-size:11px;letter-spacing:.18em;width:46px;color:#cfe6ff}
.sp-hud .sp-bar{position:relative;width:130px;height:12px;background:rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.55);border-radius:4px;overflow:hidden}
.sp-hud .sp-bar i{display:block;height:100%;background:#7fd4ff}
.sp-hud .sp-bar::after{content:"";position:absolute;inset:0;pointer-events:none;
  background:repeating-linear-gradient(90deg,transparent 0 12px,rgba(0,0,0,.45) 12px 13px)}
.sp-hud .sp-bar.fuel i{background:#ffd25e}
.sp-hud .sp-bar.low i{background:#ff5a3c}
.sp-hud .sp-bar-val{font-size:13px;font-weight:700;font-variant-numeric:tabular-nums}
.sp-hud .sp-warn{position:absolute;left:50%;top:22%;transform:translateX(-50%);
  font-size:26px;font-weight:800;letter-spacing:.14em;color:#ff5a3c;display:none;
  background:rgba(40,0,0,.72);padding:6px 18px;border-radius:8px;border:1px solid rgba(255,90,60,.7);
  text-shadow:0 1px 3px rgba(0,0,0,.9);white-space:nowrap}
.sp-hud .sp-warn.show{display:block;animation:spHudFlash .5s steps(2) 6}
@keyframes spHudFlash{50%{opacity:.35}}
.sp-hud .sp-msg{position:absolute;left:50%;bottom:118px;transform:translateX(-50%);
  font-size:17px;font-weight:600;background:rgba(0,0,0,.6);padding:8px 16px;border-radius:8px;
  border:1px solid rgba(255,255,255,.35);display:none;max-width:80vw;text-align:center;text-wrap:balance}
.sp-hud .sp-msg.show{display:block}
.sp-hud .sp-controls{position:absolute;left:16px;top:118px;font-size:11px;line-height:1.7;
  color:rgba(255,255,255,.85);text-align:left;background:rgba(0,0,0,.35);padding:6px 10px;border-radius:8px}
.sp-hud .sp-timer{position:absolute;left:16px;bottom:12px;font-size:13px;font-weight:700;
  background:rgba(0,0,0,.35);padding:6px 10px;border-radius:8px;font-variant-numeric:tabular-nums}
.sp-hud .sp-timer.low{color:#ff8a70}
.sp-hud .sp-mute{position:absolute;right:16px;bottom:12px;font-size:12px;font-weight:800;letter-spacing:.14em;
  background:rgba(60,0,0,.55);color:#ffb0a0;padding:6px 10px;border-radius:6px;border:1px solid rgba(255,90,60,.7);display:none}
.sp-hud .sp-mute.show{display:block}
.sp-hud.sp-shot .sp-controls,.sp-hud.sp-shot .sp-cross,.sp-hud.sp-shot .sp-ring{display:none}
@media (prefers-reduced-motion: reduce){.sp-hud .sp-warn.show{animation:none}}
@media (max-width:760px){.sp-hud .sp-read .sp-v{font-size:30px}.sp-hud .sp-bar{width:84px}.sp-hud .sp-controls{display:none}.sp-hud .sp-objective{max-width:60vw}.sp-hud .sp-warn{font-size:18px;white-space:normal;max-width:86vw;text-align:center}}
`;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

export function createHeadUpDisplay(rootElement) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const el = document.createElement('div');
  el.className = 'sp-hud';
  el.setAttribute('aria-label', 'Head-up display');

  el.innerHTML = `
    <div class="sp-big sp-big-l">
      <div class="sp-read"><div class="sp-k">SPD</div><div><span class="sp-v" data-f="spd">0</span><span class="sp-u">m/s</span></div></div>
      <div class="sp-read"><div class="sp-k">ALT · AGL</div><div><span class="sp-v" data-f="alt">0</span><span class="sp-u">m</span></div></div>
    </div>
    <div class="sp-big sp-big-r">
      <div class="sp-read"><div class="sp-k">HDG</div><div><span class="sp-v" data-f="hdg">000</span><span class="sp-u">°</span></div></div>
      <div class="sp-read"><div class="sp-k">V/S</div><div><span class="sp-v" data-f="vs">0</span><span class="sp-u">m/s</span></div></div>
    </div>
    <div class="sp-objective">
      <div class="sp-obj-name" data-f="objName"></div>
      <div class="sp-obj-text" data-f="objText"></div>
      <div class="sp-arrow" data-f="arrow">▲</div>
      <div class="sp-obj-dist" data-f="objDist"></div>
    </div>
    <div class="sp-ring"></div>
    <div class="sp-cross"></div>
    <div class="sp-bars">
      <div class="sp-bar-row"><span class="sp-k">THR</span><div class="sp-bar"><i data-f="thrFill"></i></div><span class="sp-bar-val" data-f="thrVal">0%</span></div>
      <div class="sp-bar-row"><span class="sp-k">FUEL</span><div class="sp-bar fuel" data-f="fuelBar"><i data-f="fuelFill"></i></div><span class="sp-bar-val" data-f="fuelVal">100%</span></div>
    </div>
    <div class="sp-warn" data-f="warn" aria-live="polite"></div>
    <div class="sp-msg" data-f="msg" aria-live="polite"></div>
    <div class="sp-timer" data-f="timer"></div>
    <div class="sp-mute" data-f="mute">MUTED</div>
    <div class="sp-controls">W / ↑ — pitch up &nbsp;·&nbsp; S / ↓ — pitch down &nbsp;·&nbsp; A / D roll &nbsp;·&nbsp; Q/E rudder<br>
      Shift/Ctrl — throttle &nbsp;·&nbsp; F flaps &nbsp;·&nbsp; B brakes &nbsp;·&nbsp; G hold to de-ice<br>
      Space drop &nbsp;·&nbsp; C camera &nbsp;·&nbsp; V mouse fly &nbsp;·&nbsp; R restart &nbsp;·&nbsp; P pause &nbsp;·&nbsp; H help &nbsp;·&nbsp; M mute</div>
  `;
  rootElement.appendChild(el);

  const f = {};
  el.querySelectorAll('[data-f]').forEach((n) => { f[n.dataset.f] = n; });

  // Screenshot presets (?shot=...) hide the controls hint and the crosshair:
  // the HUD can read the query itself, so no boot-code change is needed.
  try {
    if (new URLSearchParams(window.location.search).get('shot')) el.classList.add('sp-shot');
  } catch (e) { /* non-browser environment: ignore */ }

  let msgTimer = 0;
  let last = {};
  // Last warning text handed in by setWarning(). It is only shown while its
  // condition still holds (checked against state in update()); a warning whose
  // condition cleared is dropped instead of sticking forever (H10).
  let stickyWarning = '';

  function setText(node, key, text) {
    if (last[key] !== text) { last[key] = text; node.textContent = text; }
  }

  function update(state, mission) {
    if (!state) return;
    setText(f.spd, 'spd', String(Math.round(state.airspeed || 0)));
    setText(f.alt, 'alt', String(Math.round(state.altitudeAGL != null ? state.altitudeAGL : state.altitude || 0)));
    const hdg = (((state.heading || 0) * 180 / Math.PI) % 360 + 360) % 360;
    setText(f.hdg, 'hdg', String(Math.round(hdg)).padStart(3, '0'));
    const vs = state.verticalSpeed || 0;
    setText(f.vs, 'vs', (vs >= 0 ? '+' : '') + vs.toFixed(1));

    const thr = clamp(state.throttle || 0, 0, 1);
    f.thrFill.style.width = (thr * 100).toFixed(0) + '%';
    setText(f.thrVal, 'thrVal', Math.round(thr * 100) + '%');
    // FUEL % is % of the 160 kg tank everywhere (HUD bar and panel): the
    // panel's old "% of mission start" text was dropped because it made
    // whiteout read 10% on the bar next to "100% of mission start" — and
    // % of mission start is meaningless there anyway (16 kg IS the
    // emergency). A % of mission start was tried for both and reverted:
    // it hid the low-fuel state entirely.
    const cap = state.fuelCapacityKg > 0 ? state.fuelCapacityKg : 1;
    const fuelFrac = clamp((state.fuelKg || 0) / cap, 0, 1);
    f.fuelFill.style.width = (fuelFrac * 100).toFixed(0) + '%';
    f.fuelBar.classList.toggle('low', fuelFrac < 0.25);
    setText(f.fuelVal, 'fuelVal', Math.round(fuelFrac * 100) + '%');

    // Warning slot, recomputed every frame with a fixed priority (H10):
    const stall = !!state.stalled;
    // end state first, then stall, then a live warning only while its
    // condition still holds. The crash text is never overwritten by the
    // generic "MISSION FAILED" line, and a cleared condition clears its
    // warning instead of leaving it stuck on screen.
    let warnText = '';
    let warnColor = '#ff5a3c';
    let showWarn = false;
    const missionState = mission ? mission.state : '';
    if (missionState === 'won') {
      warnText = '✓ MISSION COMPLETE';
      warnColor = '#8dff9a';
      showWarn = true;
    } else if (missionState === 'failed') {
      warnText = state.crashed ? '✕ CRASHED' : '✕ MISSION FAILED';
      showWarn = true;
    } else if (stall) {
      warnText = 'STALL — NOSE DOWN, FULL THROTTLE';
      showWarn = true;
    } else if (stickyWarning) {
      if (stickyWarning === 'LOW FUEL' && (state.fuelKg || 0) >= 15) stickyWarning = '';
      else if (stickyWarning === 'ICING — HOLD G TO DE-ICE' && (state.iceKg || 0) <= 12) stickyWarning = '';
      else if (stickyWarning === 'STALL — NOSE DOWN, FULL THROTTLE' && !stall) stickyWarning = '';
      else if (stickyWarning === 'CRASHED' && !state.crashed) stickyWarning = '';
      if (stickyWarning) { warnText = stickyWarning; showWarn = true; }
    }
    if (showWarn) {
      f.warn.textContent = warnText;
      f.warn.style.color = warnColor;
      f.warn.classList.add('show');
    } else {
      f.warn.classList.remove('show');
      f.warn.style.color = '';
    }

    if (mission) {
      setText(f.objName, 'objName', mission.name || '');
      setText(f.objText, 'objText', mission.objectiveText || '');
      if (typeof mission.objectiveBearingDeg === 'number' && typeof state.heading === 'number') {
        // objectiveBearingDeg is ALREADY relative to the heading (the boot
        // code returns wrapAngle(targetHeading - heading)): use it as given,
        // do not subtract the heading a second time (H9 — that error was
        // exactly the heading itself, e.g. 270° shown for a target ahead).
        const rel = ((mission.objectiveBearingDeg % 360) + 360) % 360;
        // Arrow rotates to point at the objective relative to current heading.
        f.arrow.style.transform = `rotate(${rel.toFixed(0)}deg)`;
        f.arrow.style.display = '';
      } else {
        f.arrow.style.display = 'none';
      }
      if (typeof mission.objectiveDistanceM === 'number') {
        const d = mission.objectiveDistanceM;
        setText(f.objDist, 'objDist', d >= 1000 ? (d / 1000).toFixed(1) + ' km' : Math.round(d) + ' m');
      } else {
        setText(f.objDist, 'objDist', '');
      }
      if (typeof mission.timeLeft === 'number' && mission.timeLeft > 0) {
        const t = Math.max(0, Math.ceil(mission.timeLeft));
        const mm = Math.floor(t / 60), ss = String(t % 60).padStart(2, '0');
        // Charges only exist in the release mission: hide the counter when
        // there are none to show (it read "CHARGES 0" in 4 of 5 missions).
        setText(f.timer, 'timer', `TIME LEFT ${mm}:${ss}` + (mission.chargesLeft > 0 ? `  ·  CHARGES ${mission.chargesLeft}` : ''));
        f.timer.style.display = '';
        f.timer.classList.toggle('low', t <= 60);
      } else {
        f.timer.style.display = 'none';
      }
    }
  }

  function showMessage(text, seconds) {
    f.msg.textContent = text || '';
    f.msg.classList.add('show');
    if (msgTimer) clearTimeout(msgTimer);
    msgTimer = setTimeout(() => { f.msg.classList.remove('show'); msgTimer = 0; }, Math.max(0.5, seconds || 3) * 1000);
  }

  function setWarning(text) {
    // Stored, not painted directly: update() shows it only while its
    // condition still holds, and the end-state / stall priority there wins.
    stickyWarning = text || '';
    if (!text) {
      f.warn.classList.remove('show');
      f.warn.style.color = '';
    }
  }

  // On-screen mute indicator. The boot code must call this whenever mute
  // toggles (M key, pause-menu button); the HUD owns the pill, not the state.
  function setMuted(muted) {
    f.mute.classList.toggle('show', !!muted);
  }

  return { element: el, update, showMessage, setWarning, setMuted };
}
