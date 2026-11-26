// Serac Patrol — menus: title, mission select, pause, debrief, tutorial, credits.
// Original code written for this project. Pure DOM/CSS, system fonts only, high
// contrast alpine styling. Screens are a simple stack (game-ui-ux skill): only
// the top screen is visible and focus moves to its primary button on open, so
// keyboard users are never stranded.

const CSS = `
.sp-menu{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;
  font-family:system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#f2f6fb;
  --ease-out:cubic-bezier(0.23,1,0.32,1);
  background:linear-gradient(180deg,rgba(8,20,32,.82) 0%,rgba(10,26,40,.88) 55%,rgba(6,14,22,.92) 100%)}
.sp-menu[hidden]{display:none}
.sp-card{width:min(680px,92vw);max-height:92vh;overflow-y:auto;overscroll-behavior:contain;background:rgba(12,24,36,.92);
  border:1px solid rgba(160,200,235,.35);border-radius:12px;padding:26px 30px;
  box-shadow:0 18px 60px rgba(0,0,0,.6);animation:spCardIn 220ms var(--ease-out)}
@keyframes spCardIn{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
.sp-card h1{margin:0;font-size:44px;letter-spacing:.14em;color:#fff;line-height:1;
  text-shadow:0 0 24px rgba(120,190,255,.55);text-wrap:balance}
.sp-card h1 span{color:#8fd0ff}
.sp-sub{margin:6px 0 0;font-size:15px;color:#bcd6ea;letter-spacing:.06em}
.sp-tag{margin-top:10px;font-size:12px;color:#9fb8cc;letter-spacing:.1em;text-transform:uppercase}
.sp-missions{margin:18px 0 8px;display:flex;flex-direction:column;gap:8px}
.sp-mission{display:flex;gap:12px;align-items:flex-start;text-align:left;width:100%;
  background:rgba(255,255,255,.05);border:1px solid rgba(160,200,235,.22);border-radius:8px;
  padding:10px 12px;color:#f2f6fb;cursor:pointer;font:inherit;touch-action:manipulation;
  transition:background-color 160ms ease,border-color 160ms ease,box-shadow 160ms ease}
.sp-mission:hover{background:rgba(140,190,255,.16);border-color:#8fd0ff}
.sp-mission:focus-visible{background:rgba(140,190,255,.16);border-color:#8fd0ff;outline:2px solid #fff;outline-offset:2px}
.sp-mission.sel{background:rgba(140,190,255,.22);border-color:#8fd0ff;box-shadow:0 0 0 1px #8fd0ff}
.sp-mission .sp-num{font-size:20px;font-weight:800;color:#8fd0ff;min-width:28px}
.sp-mission .sp-m-name{font-weight:700;font-size:15px}
.sp-mission .sp-m-desc{font-size:13px;color:#c3d6e6;margin-top:2px}
.sp-brief{margin-top:14px;font-size:14px;line-height:1.55;color:#d7e5f2;background:rgba(0,0,0,.3);
  border-left:3px solid #8fd0ff;padding:10px 12px;border-radius:0 8px 8px 0;min-height:44px}
.sp-row{display:flex;gap:10px;margin-top:18px;flex-wrap:wrap}
.sp-btn{font:inherit;font-weight:700;font-size:15px;padding:11px 22px;border-radius:8px;cursor:pointer;
  border:1px solid transparent;color:#06121f;background:#8fd0ff;touch-action:manipulation;
  transition:transform 160ms var(--ease-out),background-color 160ms ease,border-color 160ms ease}
.sp-btn:hover,.sp-btn:focus-visible{background:#b5e0ff;outline:2px solid #fff;outline-offset:2px}
.sp-btn:active{transform:scale(.97)}
.sp-btn.ghost{background:transparent;color:#d7e5f2;border-color:rgba(200,220,240,.5)}
.sp-btn.ghost:hover,.sp-btn.ghost:focus-visible{background:rgba(255,255,255,.1);outline:2px solid #fff}
.sp-btn.danger{background:transparent;color:#ffb0a0;border-color:rgba(255,120,90,.6)}
.sp-small{font-size:12px;color:#9fb8cc;margin-top:14px;line-height:1.6}
.sp-small button{background:none;border:none;color:#8fd0ff;font:inherit;cursor:pointer;text-decoration:underline;padding:0}
.sp-small button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.sp-score{display:grid;grid-template-columns:1fr 1fr;gap:6px 18px;margin:14px 0;font-size:14px}
.sp-score b{font-variant-numeric:tabular-nums}
.sp-grade{font-size:34px;font-weight:800;color:#ffd25e}
.sp-grade.fail{color:#ff8a70}
.sp-events{margin:10px 0 0;padding-left:18px;font-size:13px;line-height:1.6;color:#d7e5f2}
.sp-ctrls{display:grid;grid-template-columns:auto 1fr;gap:4px 14px;font-size:13px;margin-top:10px}
.sp-ctrls kbd{background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.3);border-radius:4px;
  padding:1px 7px;font-family:inherit;font-size:12px;white-space:nowrap}
.sp-card h2{margin:0 0 4px;font-size:26px;letter-spacing:.06em;text-wrap:balance}
.sp-card h3{margin:16px 0 4px;font-size:15px;letter-spacing:.08em;text-transform:uppercase;color:#8fd0ff}
@media (prefers-reduced-motion: reduce){.sp-card{animation:none}.sp-btn{transition:background-color 160ms ease,border-color 160ms ease}.sp-btn:active{transform:none}}
@media (max-width:640px){.sp-card h1{font-size:30px}.sp-card{padding:14px 16px;max-height:94vh}.sp-btn{padding:9px 18px}.sp-missions{margin:12px 0 6px;gap:6px}.sp-mission{padding:8px 10px}.sp-brief{margin-top:10px;padding:6px 12px}.sp-row{margin-top:12px}.sp-small{margin-top:10px;line-height:1.5}.sp-tag{margin-top:6px}}
`;

const MISSIONS = [
  { id: 'first-light', name: '1 · First Light Check', desc: 'Dawn patrol: take off, fly the survey rings, land back home.',
    brief: 'Dawn patrol over the seracs. Take off from the base strip, fly through all three survey rings over the glacier, then land back on the home runway. Keep it smooth — the judges grade your landing.' },
  { id: 'controlled-release', name: '2 · Controlled Release', desc: 'Drop two charges into the rings to bring the seracs down.',
    brief: 'Two unstable seracs threaten the lower valley. Carry two avalanche charges and drop one into each marked ring above the seracs. Charges are limited — every miss is a charge you do not get back.' },
  { id: 'glacier-pickup', name: '3 · Glacier Pickup', desc: 'Ski-land on the glacier strip, load a climber, take off heavier.',
    brief: 'A climber is stranded on the upper glacier. Land on the short glacier strip, pick them up, then take off heavier than you arrived. The strip is short and the air is thin — plan your approach and your rotation.' },
  { id: 'whiteout-return', name: '4 · Whiteout Return', desc: 'Icing, low fuel, near-zero visibility: follow the beacons home.',
    brief: 'A storm rolled in while you were out. Ice is building on the wings, fuel is low, and visibility is near zero. Follow the beacon lights back to the lit runway and get down before the fuel or the wings give out.' },
  { id: 'free-patrol', name: '5 · Free Patrol', desc: 'Open flying: rings appear, incidents strike, stay sharp.',
    brief: 'Open flying over the range. No fixed route — survey rings appear as you fly, and the mountain throws random incidents at you: gusts, icing, a rough engine. Stay airborne for three minutes, fly at least four rings, then land anywhere safe to finish.' },
];

const CONTROLS = [
  ['W / ↑', 'Pitch up (nose up)'],
  ['S / ↓', 'Pitch down (nose down)'],
  ['← / → or A / D', 'Roll left / right'],
  ['Q / E', 'Rudder'],
  ['Shift / Ctrl', 'Throttle up / down'],
  ['F', 'Flaps'],
  ['B', 'Brakes'],
  ['G', 'Hold to de-ice'],
  ['Space', 'Drop charge / action'],
  ['C', 'Camera: chase / cockpit'],
  ['V or middle mouse', 'Toggle mouse flying'],
  ['P', 'Pause'],
  ['R', 'Restart mission'],
  ['M', 'Mute'],
  ['H', 'Help'],
];

export function createMenus(rootElement, callbacks) {
  const cb = callbacks || {};
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.appendChild(style);

  const el = document.createElement('div');
  el.className = 'sp-menu';
  el.setAttribute('role', 'dialog');
  rootElement.appendChild(el);

  let selectedMission = MISSIONS[0].id;
  let currentScreen = null;
  // Where "Got it" in the tutorial returns to. null (no menu open) means the
  // tutorial was opened mid-flight with H, so it returns to the flight;
  // 'pause' returns to the pause screen, anything else to the title.
  // The sim pause itself needs the boot code: showTutorial() calls
  // cb.onHelpOpened() when opened mid-flight, and the boot code should set
  // paused = true there (see report — menus cannot reach the sim flag).
  let helpReturn = 'title';

  function button(label, cls, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sp-btn' + (cls ? ' ' + cls : '');
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  }

  function focusFirst() {
    const b = el.querySelector('button:not([hidden])');
    if (b) b.focus();
  }

  function show(screen) {
    const prevScreen = currentScreen;
    if (screen === 'tutorial') {
      helpReturn = prevScreen === null ? 'flight' : (prevScreen === 'pause' ? 'pause' : 'title');
      if (helpReturn === 'flight' && cb.onHelpOpened) cb.onHelpOpened();
    }
    currentScreen = screen;
    el.hidden = false;
    // The dialog's accessible name follows the screen, so a screen reader
    // announces which screen opened (the container is role="dialog").
    el.setAttribute('aria-label', {
      title: 'Serac Patrol — mission select',
      pause: 'Paused',
      tutorial: 'How to Fly',
      credits: 'Credits',
    }[screen] || 'Serac Patrol');
    el.innerHTML = '';
    if (screen === 'title') el.appendChild(titleScreen());
    else if (screen === 'pause') el.appendChild(pauseScreen());
    else if (screen === 'tutorial') el.appendChild(tutorialScreen());
    else if (screen === 'credits') el.appendChild(creditsScreen());
    focusFirst();
  }

  function hide() {
    currentScreen = null;
    el.hidden = true;
    el.innerHTML = '';
  }

  function missionButton(m) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sp-mission' + (m.id === selectedMission ? ' sel' : '');
    b.setAttribute('aria-pressed', String(m.id === selectedMission));
    b.innerHTML = `<span class="sp-num">${m.name.split(' ')[0]}</span><span><span class="sp-m-name">${m.name.slice(2)}</span><div class="sp-m-desc">${m.desc}</div></span>`;
    b.addEventListener('click', () => {
      selectedMission = m.id;
      el.querySelectorAll('.sp-mission').forEach((n) => { n.classList.remove('sel'); n.setAttribute('aria-pressed', 'false'); });
      b.classList.add('sel');
      b.setAttribute('aria-pressed', 'true');
      const brief = el.querySelector('.sp-brief');
      if (brief) brief.textContent = m.brief;
    });
    return b;
  }

  function titleScreen() {
    const card = document.createElement('div');
    card.className = 'sp-card';
    card.innerHTML = `<h1>SERAC <span>PATROL</span></h1>
      <p class="sub sp-sub">Bush flying on the glacier — patrol, survey, drop, rescue, return.</p>
      <p class="sp-tag">Select a mission</p>`;
    const list = document.createElement('div');
    list.className = 'sp-missions';
    MISSIONS.forEach((m) => list.appendChild(missionButton(m)));
    card.appendChild(list);
    const brief = document.createElement('div');
    brief.className = 'sp-brief';
    brief.textContent = MISSIONS[0].brief;
    card.appendChild(brief);
    const row = document.createElement('div');
    row.className = 'sp-row';
    row.appendChild(button('▶  Start Mission', '', () => { if (cb.onStartMission) cb.onStartMission(selectedMission); }));
    row.appendChild(button('How to Fly', 'ghost', () => show('tutorial')));
    row.appendChild(button('Credits', 'ghost', () => show('credits')));
    card.appendChild(row);
    const small = document.createElement('div');
    small.className = 'sp-small';
    small.innerHTML = 'Sound starts after you press Start. M — mute · H — help · P — pause. <button type="button" id="sp-assist-link">Flight assist: ON</button> — gentle auto-level and coordinated turns.';
    const assistLink = small.querySelector('#sp-assist-link');
    let assistOn = true;
    assistLink.addEventListener('click', () => {
      assistOn = !assistOn;
      assistLink.textContent = `Flight assist: ${assistOn ? 'ON' : 'OFF'}`;
      if (cb.onToggleAssist) cb.onToggleAssist(assistOn);
    });
    card.appendChild(small);
    return card;
  }

  function pauseScreen() {
    const card = document.createElement('div');
    card.className = 'sp-card';
    card.innerHTML = '<h2>Paused</h2><p class="sp-sub">The glacier waits. The aircraft does not fly itself.</p>';
    const row = document.createElement('div');
    row.className = 'sp-row';
    row.appendChild(button('Resume', '', () => { if (cb.onResume) cb.onResume(); }));
    row.appendChild(button('Restart Mission', 'ghost', () => { if (cb.onRestart) cb.onRestart(); }));
    row.appendChild(button('Mute / Unmute', 'ghost', () => { if (cb.onToggleMute) cb.onToggleMute(); }));
    row.appendChild(button('Main Menu', 'ghost', () => show('title')));
    card.appendChild(row);
    return card;
  }

  function tutorialScreen() {
    const card = document.createElement('div');
    card.className = 'sp-card';
    card.innerHTML = '<h2>How to Fly</h2><p class="sp-sub">Keep the speed above stall and the skis on the snow.</p><h3>Controls</h3>';
    const grid = document.createElement('div');
    grid.className = 'sp-ctrls';
    CONTROLS.forEach(([k, v]) => {
      const kb = document.createElement('kbd'); kb.textContent = k;
      const d = document.createElement('span'); d.textContent = v;
      grid.appendChild(kb); grid.appendChild(d);
    });
    card.appendChild(grid);
    const tips = document.createElement('div');
    tips.className = 'sp-small';
    tips.innerHTML = 'Take off: full throttle, gentle back-pressure, rotate near 27 m/s. Landing: flaps down, 30 m/s on final, flare over the strip and let the skis settle. If the ICE lamp lights, hold G to de-ice — or descend to warmer air, which also sheds ice. Stall recovery: nose down, full throttle. Low on fuel? Land at the hut strip and hold the throttle idle to refuel.';
    card.appendChild(tips);
    const row = document.createElement('div');
    row.className = 'sp-row';
    row.appendChild(button('Got it', '', () => {
      // Mid-flight help returns to the flight (via onResume, which unpauses);
      // from the title or pause screen it returns where it came from.
      if (helpReturn === 'flight') {
        if (cb.onResume) cb.onResume();
        hide(); // the menu must close even if the resume callback only unpauses
      } else {
        show(helpReturn);
      }
    }));
    card.appendChild(row);
    return card;
  }

  function creditsScreen() {
    const card = document.createElement('div');
    card.className = 'sp-card';
    card.innerHTML = `<h2>Credits</h2>
      <p class="sp-sub">SERAC PATROL — a three.js flight game built for the make.fun Best Flight Game bounty.</p>
      <p class="sp-small">All visuals, terrain, aircraft, sound and music in v1 are procedural and synthesised in code — no third-party assets, audio files, or fonts are used. Music is an original chord-pad loop composed for this game.</p>
      <p class="sp-small">Built with three.js. Fly safe.</p>`;
    const row = document.createElement('div');
    row.className = 'sp-row';
    row.appendChild(button('Back', '', () => show('title')));
    card.appendChild(row);
    return card;
  }

  function showDebrief(results) {
    const r = results || {};
    el.hidden = false;
    el.innerHTML = '';
    currentScreen = 'debrief';
    el.setAttribute('aria-label', 'Mission debrief');
    const card = document.createElement('div');
    card.className = 'sp-card';
    const grade = r.grade || (r.success ? 'A' : '—');
    const title = r.success ? 'Mission Complete' : 'Mission Failed';
    card.innerHTML = `<h2>${title}</h2><div class="sp-grade${r.success ? '' : ' fail'}">Grade ${grade}</div>
      <p class="sp-sub">${r.missionName || ''}</p>
      <div class="sp-score">
        <span>Score</span><b>${r.score != null ? r.score : '—'}</b>
        <span>Touchdown sink rate</span><b>${r.sinkRate != null ? r.sinkRate.toFixed(1) + ' m/s' : '—'}</b>
        <span>Centreline offset</span><b>${r.centrelineOffsetM != null ? r.centrelineOffsetM.toFixed(1) + ' m' : '—'}</b>
        <span>Bank at touchdown</span><b>${r.bankDeg != null ? r.bankDeg.toFixed(1) + '°' : '—'}</b>
        <span>Flight time</span><b>${r.flightTimeS != null ? Math.floor(r.flightTimeS / 60) + ':' + String(Math.floor(r.flightTimeS % 60)).padStart(2, '0') : '—'}</b>
        <span>Fuel remaining</span><b>${r.fuelRemainingKg != null ? Math.round(r.fuelRemainingKg) + ' kg' : '—'}</b>
      </div>`;
    if (Array.isArray(r.events) && r.events.length) {
      const h = document.createElement('h3');
      h.textContent = 'Flight events';
      card.appendChild(h);
      const ul = document.createElement('ul');
      ul.className = 'sp-events';
      r.events.forEach((e) => {
        const li = document.createElement('li');
        li.textContent = String(e);
        ul.appendChild(li);
      });
      card.appendChild(ul);
    }
    if (r.debriefNote) {
      const h = document.createElement('h3');
      h.textContent = 'Debrief';
      card.appendChild(h);
      const p = document.createElement('p');
      p.className = 'sp-small';
      p.style.marginTop = '2px';
      p.textContent = r.debriefNote;
      card.appendChild(p);
    }
    if (r.whatWentWrong) {
      const h = document.createElement('h3');
      h.textContent = 'What went wrong';
      card.appendChild(h);
      const p = document.createElement('p');
      p.className = 'sp-small';
      p.style.marginTop = '2px';
      p.textContent = r.whatWentWrong;
      card.appendChild(p);
    }
    const row = document.createElement('div');
    row.className = 'sp-row';
    row.appendChild(button('Fly Again', '', () => { if (cb.onRestart) cb.onRestart(); }));
    row.appendChild(button('Main Menu', 'ghost', () => show('title')));
    card.appendChild(row);
    el.appendChild(card);
    focusFirst();
  }

  function showTitle() { show('title'); }
  function showPause() { show('pause'); }
  function showTutorial() { show('tutorial'); }
  function showCredits() { show('credits'); }

  // Title screen is the default first screen.
  show('title');

  return {
    element: el,
    showTitle, showPause, showDebrief, showTutorial, showCredits, show, hide,
    get selectedMission() { return selectedMission; },
    get currentScreen() { return currentScreen; },
    missions: MISSIONS.map((m) => ({ id: m.id, name: m.name })),
  };
}
