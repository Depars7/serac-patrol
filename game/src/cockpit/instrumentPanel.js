// Serac Patrol — lit instrument panel (DOM + one small 2D canvas, all drawn in code).
// Original code written for this project. No external assets, no images, system fonts only.
// Panel is a DOM overlay, so it stays visible in both chase and cockpit camera modes.
// Hardware read: one metal housing strip (brushed top edge, inset shadow), each
// gauge in its own bezel with a glass sheen, a circular attitude indicator with a
// bank scale, and a needle tape on the airspeed gauge. Values stay digital and
// dominant — the analog cues are secondary, never a replacement for a number.

const CSS = `
.sp-panel{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);
  display:flex;gap:8px;align-items:stretch;z-index:20;pointer-events:none;
  font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#ffd9a0;
  user-select:none;-webkit-user-select:none;box-sizing:border-box;
  background:repeating-linear-gradient(90deg,rgba(255,255,255,.014) 0 2px,transparent 2px 4px),linear-gradient(180deg,#2b2113 0%,#1a1409 55%,#100c05 100%);
  border:1px solid #6b532e;border-radius:12px;padding:8px;
  box-shadow:0 12px 30px rgba(0,0,0,.6),inset 0 1px 0 rgba(255,220,160,.28),inset 0 -2px 6px rgba(0,0,0,.6)}
.sp-panel,.sp-panel *{box-sizing:border-box}
.sp-panel .sp-gauge{position:relative;background:linear-gradient(180deg,#221a10 0%,#0d0a06 100%);
  border:2px solid #6b532e;border-radius:8px;padding:6px 8px 5px;min-width:96px;
  box-shadow:inset 0 1px 0 rgba(255,225,170,.22),inset 0 0 0 1px #0a0703,inset 0 -3px 6px rgba(0,0,0,.55),0 2px 5px rgba(0,0,0,.5);
  text-align:center;overflow:hidden}
.sp-panel .sp-gauge::after{content:"";position:absolute;inset:0;border-radius:8px;pointer-events:none;
  background:linear-gradient(115deg,rgba(255,255,255,.13) 0%,rgba(255,255,255,.03) 30%,transparent 48%)}
.sp-panel .sp-label{font-size:10px;letter-spacing:.14em;color:#d8a55e;text-transform:uppercase}
.sp-panel .sp-value{font-size:24px;font-weight:700;color:#ffe6b8;line-height:1.15;white-space:nowrap;
  font-variant-numeric:tabular-nums;text-shadow:0 0 8px rgba(255,190,90,.75)}
.sp-panel .sp-unit{font-size:10px;color:#c99a5e}
.sp-panel .sp-sub{font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;font-size:10px;line-height:1.3;
  color:#e0b878;margin-top:1px;min-height:26px;display:flex;align-items:center;justify-content:center;text-align:center}
.sp-panel canvas{display:block;width:72px;height:72px;border-radius:50%;background:#0a0d12;border:2px solid #6b532e;
  box-shadow:inset 0 0 0 1px #0a0703,0 1px 3px rgba(0,0,0,.5)}
.sp-panel .sp-tape{position:relative;height:6px;border-radius:4px;margin-top:4px;
  background:linear-gradient(90deg,rgba(255,90,60,.55) 0 33%,#241c10 33% 100%)}
.sp-panel .sp-tape::before{content:"";position:absolute;inset:0;border-radius:4px;
  background:repeating-linear-gradient(90deg,transparent 0 calc(12.5% - 1px),rgba(255,210,94,.45) calc(12.5% - 1px) 12.5%)}
.sp-panel .sp-needle{position:absolute;top:-2px;left:0;width:2px;height:10px;margin-left:-1px;background:#ffd25e;box-shadow:0 0 6px #ffb52e}
.sp-panel .sp-lamps{display:flex;flex-direction:column;gap:4px;justify-content:center;
  background:linear-gradient(180deg,#1c150c,#0d0a06);border:2px solid #6b532e;border-radius:8px;padding:6px 7px;
  box-shadow:inset 0 1px 0 rgba(255,225,170,.18),inset 0 -3px 6px rgba(0,0,0,.55),0 2px 5px rgba(0,0,0,.5)}
.sp-panel .sp-lamp{display:flex;align-items:center;gap:6px;font-size:10px;letter-spacing:.08em;color:#b3a284}
.sp-panel .sp-dot{width:12px;height:12px;border-radius:4px;background:#3a2f1e;border:1px solid #7a6a4e;
  box-shadow:inset 0 1px 2px rgba(0,0,0,.7)}
.sp-panel .sp-lamp.on{color:#ffd9a0}
.sp-panel .sp-lamp.on .sp-dot{background:#ffcf5e;box-shadow:0 0 9px #ffb52e,inset 0 0 3px rgba(255,255,255,.6);border-color:#ffb52e}
.sp-panel .sp-lamp.warn.on .sp-dot{background:#ff5a3c;box-shadow:0 0 10px #ff3b1f,inset 0 0 3px rgba(255,255,255,.6);border-color:#ff3b1f;animation:spBlink .5s steps(2) 6}
.sp-panel .sp-lamp.ice.on .sp-dot{background:#7fd4ff;box-shadow:0 0 10px #4db8ff,inset 0 0 3px rgba(255,255,255,.6);border-color:#4db8ff;animation:spBlink .6s steps(2) 5}
@keyframes spBlink{50%{opacity:.35}}
.sp-panel .sp-fuelbar{height:6px;border-radius:4px;background:#241c10;margin-top:4px;overflow:hidden}
.sp-panel .sp-fuelbar i{display:block;height:100%;background:linear-gradient(90deg,#ff9a2e,#ffd25e);border-radius:4px}
.sp-panel .sp-fuelbar.low i{background:linear-gradient(90deg,#ff3b1f,#ff7a3c)}
.sp-panel .sp-fuel .sp-value{font-size:20px}
@media (prefers-reduced-motion: reduce){.sp-panel .sp-lamp.warn.on .sp-dot,.sp-panel .sp-lamp.ice.on .sp-dot{animation:none}}
@media (max-width:760px){.sp-panel{gap:4px;bottom:6px;padding:6px}.sp-panel .sp-gauge{min-width:62px;padding:4px 5px 3px}.sp-panel .sp-value{font-size:18px}.sp-panel .sp-fuel .sp-value{font-size:15px}.sp-panel .sp-sub{font-size:9px;min-height:35px}.sp-panel canvas{width:48px;height:48px}.sp-panel .sp-lamps{padding:4px 5px}.sp-panel .sp-dot{width:10px;height:10px}}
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
  att.width = 72; att.height = 72;
  attWrap.appendChild(att);
  el.appendChild(attWrap);

  function gauge(label, unit) {
    const g = document.createElement('div');
    g.className = 'sp-gauge';
    g.innerHTML = `<div class="sp-label">${label}</div><div class="sp-value">—</div><div class="sp-unit">${unit}</div><div class="sp-sub"></div>`;
    el.appendChild(g);
    return { element: g, value: g.querySelector('.sp-value'), sub: g.querySelector('.sp-sub') };
  }
  // Same four quantities as the HUD, same short names (SPD / ALT / HDG / V/S),
  // with the full word as the sub-label so both readouts agree.
  const spd = gauge('SPD', 'm/s');
  // Needle tape under the airspeed value: 0–80 m/s, ticks every 10 m/s, red
  // stall band below ~27 m/s. The digital value stays the primary read; the
  // tape is the at-a-glance analog cue (and the only place airspeed is a needle).
  const spdTape = document.createElement('div');
  spdTape.className = 'sp-tape';
  spdTape.setAttribute('aria-hidden', 'true');
  spdTape.innerHTML = '<span class="sp-needle"></span>';
  spd.element.insertBefore(spdTape, spd.sub);
  const spdNeedle = spdTape.querySelector('.sp-needle');
  const alt = gauge('ALT', 'm MSL');
  const hdg = gauge('HDG', '°');
  const vs = gauge('V/S', 'm/s');
  const rpm = gauge('RPM', '×100 rpm');

  // Fuel gauge with bar.
  const fuel = document.createElement('div');
  fuel.className = 'sp-gauge sp-fuel';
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
    const w = att.width, h = att.height, cx = w / 2, cy = h / 2, r = w / 2 - 2;
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    // Clip to the round dial.
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(cx, cy);
    ctx.rotate(-rollDeg * Math.PI / 180);
    // Bank scale ticks on the rim: they rotate with the horizon ball, and the
    // fixed lubber triangle at 12 o'clock reads the bank against them.
    ctx.strokeStyle = 'rgba(255,230,184,.9)';
    ctx.lineWidth = 2;
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const rad = a * Math.PI / 180;
      const x1 = Math.sin(rad) * (r - 2), y1 = -Math.cos(rad) * (r - 2);
      const x2 = Math.sin(rad) * (r - 9), y2 = -Math.cos(rad) * (r - 9);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    const pitchPx = clamp(pitchDeg, -30, 30) * 1.1;
    ctx.save();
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
    ctx.restore();
    // Rim ring, fixed lubber triangle, fixed aircraft symbol (none of these
    // rotate with the horizon).
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(255,230,184,.5)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, r - 0.5, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ffd25e';
    ctx.beginPath(); ctx.moveTo(-5, -r + 1); ctx.lineTo(5, -r + 1); ctx.lineTo(0, -r + 8); ctx.closePath(); ctx.fill();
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

  // Sub-labels are two lines by design (descriptor, then the detail) with the
  // exact same words as before — the old single line wrapped mid-phrase
  // ("Airspeed · 170" / "km/h", "75% of 160 kg" / "tank") and the gauges came
  // out ragged. Only writes the DOM when the text actually changes.
  function setSub(node, line1, line2) {
    const key = line1 + '\n' + line2;
    if (node._lastSub !== key) { node._lastSub = key; node.innerHTML = line1 + '<br>' + line2; }
  }

  function update(s) {
    if (!s) return;
    const spdMs = typeof s.airspeed === 'number' ? s.airspeed : 0;
    spd.value.textContent = String(Math.round(spdMs));
    spdNeedle.style.left = (clamp(spdMs, 0, 80) / 80 * 100).toFixed(1) + '%';
    setSub(spd.sub, 'Airspeed', (spdMs * 3.6).toFixed(0) + ' km/h');
    const altM = typeof s.altitude === 'number' ? s.altitude : 0;
    alt.value.textContent = String(Math.round(altM));
    setSub(alt.sub, 'Altitude', 'AGL ' + Math.round(s.altitudeAGL || 0) + ' m');
    const hdgDeg = (((typeof s.heading === 'number' ? s.heading : 0) * 180 / Math.PI) % 360 + 360) % 360;
    hdg.value.textContent = String(Math.round(hdgDeg)).padStart(3, '0');
    setSub(hdg.sub, 'Heading', compassPoint(hdgDeg));
    const vsMs = typeof s.verticalSpeed === 'number' ? s.verticalSpeed : 0;
    vs.value.textContent = (vsMs >= 0 ? '+' : '') + vsMs.toFixed(1);
    setSub(vs.sub, 'Vertical speed', s.onGround ? 'ON GROUND' : (vsMs > 0.5 ? 'CLIMB' : vsMs < -0.5 ? 'DESCEND' : 'LEVEL'));
    rpm.value.textContent = String(Math.round((s.rpm || 0) / 100));
    setSub(rpm.sub, 'Throttle', Math.round((s.throttle || 0) * 100) + '%');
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
    setSub(fuelSub, Math.round(tankFrac * 100) + '%', 'of 160 kg tank');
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
