// Serac Patrol — lit instrument panel (DOM + one small 2D canvas, all drawn in code).
// Original code written for this project. No external assets, no images, system fonts only.
// Panel is a DOM overlay, so it stays visible in both chase and cockpit camera modes.

const CSS = `
.sp-panel{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);
  display:flex;gap:8px;align-items:stretch;z-index:20;pointer-events:none;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#ffd9a0;
  user-select:none;-webkit-user-select:none}
.sp-panel .sp-gauge{background:linear-gradient(180deg,#1a140d 0%,#0d0a06 100%);
  border:1px solid #4a3820;border-radius:8px;padding:6px 8px 5px;min-width:86px;
  box-shadow:0 0 14px rgba(255,170,60,.18),inset 0 0 18px rgba(255,150,40,.08);
  text-align:center}
.sp-panel .sp-label{font-size:10px;letter-spacing:.14em;color:#d8a55e;text-transform:uppercase}
.sp-panel .sp-value{font-size:24px;font-weight:700;color:#ffe6b8;line-height:1.15;
  text-shadow:0 0 8px rgba(255,190,90,.75)}
.sp-panel .sp-unit{font-size:10px;color:#c99a5e}
.sp-panel .sp-sub{font-size:11px;color:#e0b878;margin-top:1px}
.sp-panel canvas{display:block;border-radius:6px;background:#0a0d12}
.sp-panel .sp-lamps{display:flex;flex-direction:column;gap:4px;justify-content:center}
.sp-panel .sp-lamp{display:flex;align-items:center;gap:5px;font-size:10px;letter-spacing:.08em;color:#b3a284}
.sp-panel .sp-dot{width:10px;height:10px;border-radius:50%;background:#57493a;border:1px solid #7a6a4e}
.sp-panel .sp-lamp.on{color:#ffd9a0}
.sp-panel .sp-lamp.on .sp-dot{background:#ffcf5e;box-shadow:0 0 9px #ffb52e;border-color:#ffb52e}
.sp-panel .sp-lamp.warn.on .sp-dot{background:#ff5a3c;box-shadow:0 0 10px #ff3b1f;border-color:#ff3b1f;animation:spBlink .5s steps(2) infinite}
.sp-panel .sp-lamp.ice.on .sp-dot{background:#7fd4ff;box-shadow:0 0 10px #4db8ff;border-color:#4db8ff;animation:spBlink .6s steps(2) infinite}
@keyframes spBlink{50%{opacity:.35}}
.sp-panel .sp-fuelbar{height:6px;border-radius:3px;background:#241c10;margin-top:4px;overflow:hidden}
.sp-panel .sp-fuelbar i{display:block;height:100%;background:linear-gradient(90deg,#ff9a2e,#ffd25e);border-radius:3px}
.sp-panel .sp-fuelbar.low i{background:linear-gradient(90deg,#ff3b1f,#ff7a3c)}
@media (max-width:760px){.sp-panel{gap:4px;bottom:6px}.sp-panel .sp-gauge{min-width:62px;padding:4px 5px 3px}.sp-panel .sp-value{font-size:18px}}
`;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

export function createInstrumentPanel(rootElement) {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const el = document.createElement('div');
  el.className = 'sp-panel';
  el.setAttribute('aria-label', 'Instrument panel');

  // Attitude canvas (artificial horizon, drawn in code).
  const attWrap = document.createElement('div');
  attWrap.className = 'sp-gauge';
  attWrap.innerHTML = '<div class="sp-label">Attitude</div>';
  const att = document.createElement('canvas');
  att.width = 92; att.height = 72;
  attWrap.appendChild(att);
  el.appendChild(attWrap);

  function gauge(label, unit) {
    const g = document.createElement('div');
    g.className = 'sp-gauge';
    g.innerHTML = `<div class="sp-label">${label}</div><div class="sp-value">—</div><div class="sp-unit">${unit}</div><div class="sp-sub"></div>`;
    el.appendChild(g);
    return { value: g.querySelector('.sp-value'), sub: g.querySelector('.sp-sub') };
  }
  // Same four quantities as the HUD, same short names (SPD / ALT / HDG / V/S),
  // with the full word as the sub-label so both readouts agree.
  const spd = gauge('SPD', 'm/s');
  const alt = gauge('ALT', 'm MSL');
  const hdg = gauge('HDG', '°');
  const vs = gauge('V/S', 'm/s');
  const rpm = gauge('RPM', '×100 rpm');

  // Fuel gauge with bar.
  const fuel = document.createElement('div');
  fuel.className = 'sp-gauge';
  fuel.innerHTML = '<div class="sp-label">Fuel</div><div class="sp-value">—</div><div class="sp-fuelbar"><i style="width:100%"></i></div><div class="sp-sub"></div>';
  el.appendChild(fuel);
  const fuelVal = fuel.querySelector('.sp-value');
  const fuelBar = fuel.querySelector('.sp-fuelbar');
  const fuelFill = fuel.querySelector('i');
  const fuelSub = fuel.querySelector('.sp-sub');

  // Warning / damage lamps.
  const lamps = document.createElement('div');
  lamps.className = 'sp-lamps';
  const lampDefs = [
    ['ice', 'ICE', 'ice'],
    ['engine', 'ENG', 'warn'],
    ['controls', 'CTRL', 'warn'],
    ['skis', 'SKIS', 'warn'],
    ['fuelLeak', 'LEAK', 'warn'],
  ];
  const lampEls = {};
  for (const [key, label, cls] of lampDefs) {
    const l = document.createElement('div');
    l.className = 'sp-lamp ' + cls;
    l.innerHTML = `<span class="sp-dot"></span><span>${label}</span>`;
    lamps.appendChild(l);
    lampEls[key] = l;
  }
  el.appendChild(lamps);

  rootElement.appendChild(el);

  // (No mission-start fuel capture: fuel is % of the 160 kg tank everywhere.)

  const ctx = att.getContext('2d');

  function drawAttitude(pitchDeg, rollDeg) {
    const w = att.width, h = att.height, cx = w / 2, cy = h / 2;
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    // Clip to rounded panel area.
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-rollDeg * Math.PI / 180);
    const pitchPx = clamp(pitchDeg, -30, 30) * 1.1;
    ctx.translate(0, pitchPx);
    // Sky / ground.
    ctx.fillStyle = '#2b4a6b';
    ctx.fillRect(-w, -h, w * 2, h);
    ctx.fillStyle = '#5a3d22';
    ctx.fillRect(-w, 0, w * 2, h);
    // Horizon line + pitch ladder.
    ctx.strokeStyle = '#ffe6b8';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(-w, 0); ctx.lineTo(w, 0); ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,230,184,.65)';
    for (const p of [-20, -10, 10, 20]) {
      const y = -p * 1.1, len = p % 20 === 0 ? 18 : 10;
      ctx.beginPath(); ctx.moveTo(-len, y); ctx.lineTo(len, y); ctx.stroke();
    }
    ctx.restore();
    // Fixed aircraft symbol (does not rotate with horizon).
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = '#ffd25e';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-22, 0); ctx.lineTo(-8, 0); ctx.moveTo(8, 0); ctx.lineTo(22, 0);
    ctx.moveTo(0, -4); ctx.lineTo(0, 4);
    ctx.stroke();
    ctx.fillStyle = '#ffd25e';
    ctx.beginPath(); ctx.arc(0, 0, 2.5, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  function setLamp(key, on) {
    const l = lampEls[key];
    if (l) l.classList.toggle('on', !!on);
  }

  function update(s) {
    if (!s) return;
    const spdMs = typeof s.airspeed === 'number' ? s.airspeed : 0;
    spd.value.textContent = String(Math.round(spdMs));
    spd.sub.textContent = 'Airspeed · ' + (spdMs * 3.6).toFixed(0) + ' km/h';
    const altM = typeof s.altitude === 'number' ? s.altitude : 0;
    alt.value.textContent = String(Math.round(altM));
    alt.sub.textContent = 'Altitude · AGL ' + Math.round(s.altitudeAGL || 0) + ' m';
    const hdgDeg = (((typeof s.heading === 'number' ? s.heading : 0) * 180 / Math.PI) % 360 + 360) % 360;
    hdg.value.textContent = String(Math.round(hdgDeg)).padStart(3, '0');
    hdg.sub.textContent = 'Heading · ' + compassPoint(hdgDeg);
    const vsMs = typeof s.verticalSpeed === 'number' ? s.verticalSpeed : 0;
    vs.value.textContent = (vsMs >= 0 ? '+' : '') + vsMs.toFixed(1);
    vs.sub.textContent = 'Vertical speed · ' + (s.onGround ? 'ON GROUND' : (vsMs > 0.5 ? 'CLIMB' : vsMs < -0.5 ? 'DESCEND' : 'LEVEL'));
    rpm.value.textContent = String(Math.round((s.rpm || 0) / 100));
    rpm.sub.textContent = 'Throttle ' + Math.round((s.throttle || 0) * 100) + '%';
    // Fuel reads in kg, bar + sub are % of the 160 kg tank — one rule in
    // the HUD and the panel. "% of mission start" was tried and reverted:
    // it made whiteout read 10% on the bar next to "100% of mission start",
    // and a % of mission start hides the low-fuel emergency entirely
    // (16 kg at start would read 100%). The old audit complaint (45 kg
    // looking 28% burned) was about the label, not the number: kg is the
    // honest figure and the bar now says plainly what it is.
    const fuelKg = s.fuelKg || 0;
    const cap = s.fuelCapacityKg > 0 ? s.fuelCapacityKg : 160;
    const tankFrac = clamp(fuelKg / cap, 0, 1);
    fuelVal.textContent = Math.round(fuelKg) + ' kg';
    fuelFill.style.width = (tankFrac * 100).toFixed(1) + '%';
    fuelBar.classList.toggle('low', tankFrac < 0.25);
    fuelSub.textContent = Math.round(tankFrac * 100) + '% of 160 kg tank';
    drawAttitude(s.pitch || 0, s.roll || 0);
    setLamp('ice', (s.iceKg || 0) > 2);
    const d = s.damage || {};
    setLamp('engine', d.engine > 0.05);
    setLamp('controls', d.controls > 0.05);
    setLamp('skis', d.skis > 0.05);
    setLamp('fuelLeak', d.fuelLeak > 0.05);
    el.classList.toggle('sp-stalled', !!s.stalled);
  }

  function compassPoint(deg) {
    // 16 points: the old 8-point rose called 27–34° "NE", which is NNE.
    const pts = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return pts[Math.round(deg / 22.5) % 16];
  }

  return { element: el, update };
}
