// Serac Patrol — synthesised audio engine (WebAudio only, no audio files).
// Original code written for this project. The AudioContext is created lazily
// and ONLY inside a user-gesture handler: resume() refuses to create one
// before any gesture (checked via the User Activation API plus a
// pointerdown/keydown listener), so a boot-time startMission -> resume() call
// is a no-op and no context exists until the player clicks or presses a key.
// Sound therefore really does start only after the player presses Start.
// Bus layout (audio-design skill): Master <- Music, SFX, Engine, Wind. Sliders
// would map to bus gain squared; here mute silences Master. All music is an
// original slow chord-pad arpeggio (Am9 – Fmaj7 – Cmaj7 – G6) written for this
// game — no third-party melodies. SFX pitch/volume get small random offsets so
// repeats never sound identical.

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

// Original progression, slow and calm: Am9, Fmaj7, Cmaj7, G6.
// Frequencies in Hz (A4 = 440).
const CHORDS = [
  [220.00, 261.63, 329.63, 493.88], // Am9: A C E B
  [174.61, 220.00, 261.63, 329.63], // Fmaj7: F A C E
  [261.63, 329.63, 392.00, 493.88], // Cmaj7: C E G B
  [196.00, 246.94, 293.66, 329.63], // G6: G B D E
];
const BAR_SECONDS = 4.0; // one chord per bar, one note per beat

export function createAudioEngine() {
  let ctx = null;
  let master = null, musicBus = null, sfxBus = null, engineBus = null, windBus = null;
  let muted = false;
  let engineOsc1 = null, engineOsc2 = null, engineFilter = null, engineGain = null;
  let windSource = null, windFilter = null, windGain = null;
  let musicTimer = null, musicOn = false;
  let musicStep = 0; // eighth-note steps through the progression
  let noiseBuffer = null;
  // True once any pointer/key gesture has happened on this page. Combined
  // with navigator.userActivation below, this is the gate for creating the
  // AudioContext: nothing at boot (no gesture yet) may create one.
  let gestureSeen = false;

  function userHasGestured() {
    if (gestureSeen) return true;
    try {
      const ua = navigator.userActivation;
      if (ua) return !!(ua.isActive || ua.hasBeenActive);
    } catch (e) { /* older browser: fall through to gestureSeen */ }
    return false;
  }

  function ensureContext() {
    if (ctx) return ctx;
    // Never create the context before a user gesture: the boot code calls
    // resume()/startMusic() with no gesture in progress, and that call must
    // stay a no-op. Creation happens only from a gesture handler (below) or
    // from a resume() call made inside one (e.g. the Start button click).
    if (!userHasGestured()) return null;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.9;
    // Gentle limiter-style safety: keep the summed mix below clipping.
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -12;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    master.connect(comp);
    comp.connect(ctx.destination);

    musicBus = ctx.createGain(); musicBus.gain.value = 0.16; musicBus.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.5; sfxBus.connect(master);
    engineBus = ctx.createGain(); engineBus.gain.value = 0.0; engineBus.connect(master);
    windBus = ctx.createGain(); windBus.gain.value = 0.0; windBus.connect(master);

    // Shared white-noise buffer for wind / crash / touchdown.
    const len = ctx.sampleRate * 2;
    noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

    // Engine drone: two detuned saws through a lowpass, pitch follows RPM.
    engineOsc1 = ctx.createOscillator(); engineOsc1.type = 'sawtooth'; engineOsc1.frequency.value = 55;
    engineOsc2 = ctx.createOscillator(); engineOsc2.type = 'sawtooth'; engineOsc2.frequency.value = 55.7;
    engineFilter = ctx.createBiquadFilter(); engineFilter.type = 'lowpass'; engineFilter.frequency.value = 320; engineFilter.Q.value = 1.2;
    engineGain = ctx.createGain(); engineGain.gain.value = 0.0;
    engineOsc1.connect(engineFilter); engineOsc2.connect(engineFilter);
    engineFilter.connect(engineGain); engineGain.connect(engineBus);
    engineOsc1.start(); engineOsc2.start();

    // Wind: looped noise through a bandpass whose frequency follows airspeed.
    windSource = ctx.createBufferSource();
    windSource.buffer = noiseBuffer; windSource.loop = true;
    windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 400; windFilter.Q.value = 0.6;
    windGain = ctx.createGain(); windGain.gain.value = 0.0;
    windSource.connect(windFilter); windFilter.connect(windGain); windGain.connect(windBus);
    windSource.start();
    return ctx;
  }

  function resume() {
    const c = ensureContext();
    if (c && c.state === 'suspended') {
      c.resume().catch(() => { /* autoplay policy: stays suspended until a gesture */ });
    }
    return c;
  }

  function setMuted(value) {
    muted = !!value;
    if (master && ctx) {
      master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.05);
    }
  }

  function blip(freq, dur, type, vol, when) {
    if (!ctx || !sfxBus) return;
    const t0 = when || ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol || 0.25, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(sfxBus);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }

  function noiseBurst(dur, vol, filterFreq, filterType) {
    if (!ctx || !sfxBus || !noiseBuffer) return;
    const t0 = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.playbackRate.value = 0.8 + Math.random() * 0.4; // small variation per play
    const f = ctx.createBiquadFilter();
    f.type = filterType || 'lowpass'; f.frequency.value = filterFreq || 800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol || 0.4, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(sfxBus);
    src.start(t0); src.stop(t0 + dur + 0.05);
  }

  function update(state, dt) {
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const thr = clamp(state ? state.throttle || 0 : 0, 0, 1);
    const rpm = state && state.rpm ? clamp(state.rpm / 2600, 0, 1.2) : thr;
    const speed = state ? state.airspeed || 0 : 0;
    const onGround = !!(state && state.onGround);
    const crashed = !!(state && state.crashed);

    // Engine: pitch 55–140 Hz with RPM, louder with throttle; quiet on ground idle.
    const freq = 52 + rpm * 88;
    engineOsc1.frequency.setTargetAtTime(freq, t, 0.08);
    engineOsc2.frequency.setTargetAtTime(freq * 1.012, t, 0.08);
    engineFilter.frequency.setTargetAtTime(280 + rpm * 900, t, 0.1);
    const engVol = crashed ? 0 : (onGround ? 0.05 + thr * 0.10 : 0.08 + thr * 0.16);
    engineGain.gain.setTargetAtTime(engVol, t, 0.1);

    // Wind: louder + brighter with airspeed, silent on the ground.
    const windVol = onGround ? 0 : clamp(speed / 90, 0, 1) * 0.22;
    windGain.gain.setTargetAtTime(windVol, t, 0.15);
    windFilter.frequency.setTargetAtTime(300 + clamp(speed, 0, 90) * 9, t, 0.15);
  }

  function playStallHorn() {
    if (!ctx || !sfxBus) return;
    // Duck the music under the warning (audio-design: ducking must act on
    // a bus, never overwrite a slider — the music bus dips to 0.05 and
    // returns to its 0.16 level, so the horn cuts through).
    if (musicBus) {
      const t = ctx.currentTime;
      musicBus.gain.setTargetAtTime(0.05, t, 0.05);
      musicBus.gain.setTargetAtTime(0.16, t + 0.6, 0.25);
    }
    // Two-tone warning: 620 Hz then 470 Hz, alternating while called.
    blip(620, 0.22, 'square', 0.12);
    blip(470, 0.22, 'square', 0.12, ctx.currentTime + 0.24);
  }

  // De-ice (G): a short high hiss of the boots shedding ice, plus a soft
  // confirmation chime when the cycle starts. Called once per G press
  // (main.js keydown edge), never per frame, so holding G does not stack
  // a hiss every frame.
  function playDeice() {
    if (!ctx || !sfxBus) return;
    noiseBurst(0.7, 0.3, 2800, 'bandpass');
    blip(880, 0.15, 'sine', 0.15, ctx.currentTime + 0.7);
  }

  function playTouchdown(sinkRate) {
    // Called with the touchdown sink rate in m/s (main.js passes
    // state.touchdownSinkRate). The old `hard ? ...` test treated ANY
    // non-zero sink as hard, so the soft branch was dead: every landing,
    // however gentle, played the hard thud. Threshold 4 m/s matches the
    // landing judge (judgeLanding: sink > 4 is firm/hard, <= 2.5 soft).
    const isHard = typeof sinkRate === 'number' ? sinkRate > 4 : !!sinkRate;
    if (!ctx) return;
    noiseBurst(isHard ? 0.35 : 0.18, isHard ? 0.5 : 0.28, isHard ? 500 : 900);
    blip(isHard ? 70 : 90, isHard ? 0.3 : 0.18, 'sine', isHard ? 0.5 : 0.3);
  }

  function playCrash() {
    if (!ctx) return;
    noiseBurst(0.9, 0.8, 400);
    blip(55, 0.8, 'sine', 0.7);
    blip(38, 1.1, 'sine', 0.5, ctx.currentTime + 0.1);
  }

  function playRadioBlip() {
    if (!ctx) return;
    blip(1180, 0.09, 'sine', 0.18);
    blip(1560, 0.12, 'sine', 0.15, ctx.currentTime + 0.11);
  }

  function playChargeDrop() {
    if (!ctx) return;
    // Falling whistle + soft thump: charge away.
    if (!sfxBus) return;
    const t0 = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(900, t0);
    o.frequency.exponentialRampToValueAtTime(220, t0 + 0.7);
    g.gain.setValueAtTime(0.22, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.75);
    o.connect(g); g.connect(sfxBus);
    o.start(t0); o.stop(t0 + 0.8);
    blip(120, 0.25, 'sine', 0.3, t0 + 0.75);
  }

  // Music: one soft pad note per beat, cycling the four chords; a new chord
  // each bar. Scheduled on a lookahead timer so timing does not depend on
  // frame rate. Ducking: playStallHorn() dips the music bus while the horn
  // sounds (see above).
  function scheduleMusicStep() {
    if (!ctx || !musicOn) return;
    const bar = Math.floor(musicStep / 4) % CHORDS.length;
    const chord = CHORDS[bar];
    const note = chord[musicStep % chord.length];
    const t0 = ctx.currentTime + 0.02;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = note * (1 + (Math.random() - 0.5) * 0.002);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(0.5, t0 + 0.3);
    g.gain.setValueAtTime(0.5, t0 + BAR_SECONDS - 0.4);
    g.gain.linearRampToValueAtTime(0, t0 + BAR_SECONDS);
    o.connect(g); g.connect(musicBus);
    o.start(t0); o.stop(t0 + BAR_SECONDS + 0.05);
    // Soft root drone under each bar.
    const d = ctx.createOscillator();
    const dg = ctx.createGain();
    d.type = 'sine'; d.frequency.value = chord[0] / 2;
    dg.gain.setValueAtTime(0, t0);
    dg.gain.linearRampToValueAtTime(0.35, t0 + 0.5);
    dg.gain.linearRampToValueAtTime(0, t0 + BAR_SECONDS);
    d.connect(dg); dg.connect(musicBus);
    d.start(t0); d.stop(t0 + BAR_SECONDS + 0.05);
    musicStep += 1;
  }

  function startMusic() {
    const c = resume();
    if (!c || musicOn) return;
    musicOn = true;
    scheduleMusicStep();
    musicTimer = setInterval(scheduleMusicStep, BAR_SECONDS * 1000);
  }

  function stopMusic() {
    musicOn = false;
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
  }

  // First-gesture unlock: a real user-gesture handler, so creating the
  // context here is allowed. resume() is idempotent, and once the context
  // exists these handlers do nothing. Music still only starts when the boot
  // code calls startMusic() (i.e. after Start), never from this unlock.
  function onUserGesture() {
    gestureSeen = true;
    if (!ctx) resume();
  }
  window.addEventListener('pointerdown', onUserGesture);
  window.addEventListener('keydown', onUserGesture);

  return {
    resume,
    setMuted,
    get muted() { return muted; },
    update,
    playStallHorn,
    playDeice,
    playTouchdown,
    playCrash,
    playRadioBlip,
    playChargeDrop,
    startMusic,
    stopMusic,
  };
}
