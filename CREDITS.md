# CREDITS

## Serac Patrol — v1

All art, sounds, music, names and text in this entry are original and
procedural, made by the game's own code. There are **no third-party assets**
in v1: no downloaded textures, models, audio or fonts.

- **Aircraft, terrain, sky, runway, instruments, HUD, icons** — built in code
  (three.js primitives, vertex colours, DOM/CSS instruments).
- **Sounds and music** — synthesised live with WebAudio in
  `game/src/audio/engineSynth.js` (engine drone, wind, stall horn, touchdown,
  crash, radio blips, an original calm music loop). No audio files.
- **three.js r160** — vendored minified build
  `game/vendor/three.module.min.js` (MIT licence, Copyright Three.js Authors).
  This is a library, not a game asset; it is listed as vendored in the dossier.
- **make.fun kit library** — `vendor/makefun-game.ts`, copied unchanged from
  the competition kit.

The MIT LICENSE at the repository root covers the game's code. It does not
cover the vendored three.js build, which keeps its own MIT licence, or the
make.fun kit library, which keeps the kit's terms.

## In-game credits

The same credits appear in the game's Credits panel (title screen → Credits).
