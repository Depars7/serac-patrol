// Serac Patrol — mission catalogue. Plain data, no DOM, no three.js.
// Five missions; every one is winnable and losable from its own setup.
// weather: 'clear' | 'cloud' | 'storm' | 'whiteout'
// timeOfDay: 'dawn' | 'day' | 'dusk' | 'night'

export const MISSIONS = [
  {
    id: 'first-light',
    name: 'First Light Check',
    briefing:
      'Dawn patrol over the seracs. Take off from the base strip, fly through all three survey rings over the glacier, then land back on the home runway. ' +
      'Keep it smooth — the judges grade your landing.',
    winText: 'First light check complete. All rings flown, skis down safe. The glacier is quiet this morning.',
    failText: 'First light check failed. The patrol did not make it home intact.',
    objectives: [
      { id: 'takeoff', text: 'Take off from the base strip', kind: 'takeoff' },
      { id: 'rings', text: 'Fly through all 3 survey rings', kind: 'rings' },
      { id: 'land', text: 'Land back on the home runway', kind: 'land' },
    ],
    setup: {
      weather: 'clear',
      fuelKg: 120,
      payloadKg: 0,
      charges: 0,
      spawn: { x: 0, y: 0, z: 0, heading: 0 },
      timeOfDay: 'dawn',
    },
  },
  {
    id: 'controlled-release',
    name: 'Controlled Release',
    briefing:
      'Two unstable seracs threaten the lower valley. Carry two avalanche charges and drop one into each marked ring above the seracs. ' +
      'Charges are limited — every miss is a charge you do not get back.',
    winText: 'Both charges on target. The seracs came down clean, away from the valley.',
    failText: 'Controlled release failed. A charge was wasted or the patrol never made it home.',
    objectives: [
      { id: 'takeoff', text: 'Take off from the base strip', kind: 'takeoff' },
      { id: 'drop-1', text: 'Drop a charge into ring 1', kind: 'drop' },
      { id: 'drop-2', text: 'Drop a charge into ring 2', kind: 'drop' },
      { id: 'land', text: 'Land back on the home runway', kind: 'land' },
    ],
    setup: {
      weather: 'cloud',
      fuelKg: 130,
      payloadKg: 24,
      charges: 2,
      spawn: { x: 0, y: 0, z: 0, heading: 0 },
      timeOfDay: 'day',
    },
  },
  {
    id: 'glacier-pickup',
    name: 'Glacier Pickup',
    briefing:
      'A climber is stranded on the upper glacier. Land on the short glacier strip, pick them up, then take off heavier than you arrived. ' +
      'The strip is short and the air is thin — plan your approach and your rotation.',
    winText: 'Climber aboard and airborne. The glacier lets go of one more.',
    failText: 'Glacier pickup failed. The climber is still up there.',
    objectives: [
      { id: 'takeoff', text: 'Take off from the base strip', kind: 'takeoff' },
      { id: 'land-glacier', text: 'Land on the glacier strip', kind: 'land-glacier' },
      { id: 'pickup', text: 'Pick up the climber (stop on the strip)', kind: 'pickup' },
      { id: 'takeoff-heavy', text: 'Take off from the glacier, heavier', kind: 'takeoff' },
      { id: 'land', text: 'Land back on the home runway', kind: 'land' },
    ],
    setup: {
      weather: 'cloud',
      fuelKg: 140,
      payloadKg: 0,
      charges: 0,
      spawn: { x: 0, y: 0, z: 0, heading: 0 },
      timeOfDay: 'day',
    },
  },
  {
    id: 'whiteout-return',
    name: 'Whiteout Return',
    briefing:
      'A storm rolled in while you were out. Ice is building on the wings, fuel is low, and visibility is near zero. ' +
      'Follow the beacon lights back to the lit runway and get down before the fuel or the wings give out.',
    winText: 'Down safe in the whiteout. The beacons did their job — and so did you.',
    failText: 'Whiteout return failed. The storm kept the runway.',
    objectives: [
      { id: 'beacons', text: 'Fly through both beacon rings', kind: 'rings' },
      { id: 'land', text: 'Land on the lit runway', kind: 'land' },
    ],
    setup: {
      weather: 'whiteout',
      fuelKg: 45,
      payloadKg: 0,
      charges: 0,
      spawn: { x: -600, y: 120, z: -800, heading: 0.6 },
      timeOfDay: 'dusk',
    },
  },
  {
    id: 'free-patrol',
    name: 'Free Patrol',
    briefing:
      'Open flying over the range. No fixed route — survey rings appear as you fly, and the mountain throws random incidents at you: gusts, icing, a rough engine. ' +
      'Stay airborne for three minutes, fly at least four rings, then land anywhere safe to finish.',
    winText: 'Patrol complete. Three minutes in the air, rings flown, incidents handled, skis down.',
    failText: 'Free patrol failed. The mountain won this round.',
    objectives: [
      { id: 'takeoff', text: 'Take off from the base strip', kind: 'takeoff' },
      { id: 'patrol-time', text: 'Stay airborne for 3 minutes', kind: 'airtime' },
      { id: 'rings', text: 'Fly through at least 4 rings', kind: 'rings' },
      { id: 'land', text: 'Land safely to finish the patrol', kind: 'land' },
    ],
    // Progressive rings (Free Patrol only): the runner activates one ring
    // at a time — the first ring is present at mission start and the next
    // appears only after the current one is passed. See missionRunner.js
    // (spawnNextRing / ringSpawnProgress). Every other mission shows all
    // of its rings from the start.
    progressiveRings: true,
    setup: {
      weather: 'cloud',
      fuelKg: 150,
      payloadKg: 0,
      charges: 0,
      spawn: { x: 0, y: 0, z: 0, heading: 0 },
      timeOfDay: 'day',
    },
  },
];

export function getMissionById(id) {
  return MISSIONS.find((m) => m.id === id) || null;
}
