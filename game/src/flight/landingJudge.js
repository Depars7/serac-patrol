// Serac Patrol — landing judge. Plain math, no DOM, no three.js.
// Called on touchdown; grades the landing the pilot just made.

const clamp = (v, lo, hi) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo);

// runway: { centrelineX?, centrelineZ?, heading?, lengthM? } — only the
// centreline error is graded here; the caller supplies it (or state value).
// state.touchdownSinkRate / touchdownBankDeg are set by stepAerodynamics;
// state.touchdownCentrelineErrorM may be set by the world layer, else the
// caller passes it via runway.centrelineErrorM.
export function judgeLanding(state, runway = {}) {
  const sinkRate = Math.max(
    0,
    typeof state.touchdownSinkRate === 'number' ? state.touchdownSinkRate : 0,
  );
  const bankDeg = Math.abs(
    typeof state.touchdownBankDeg === 'number' ? state.touchdownBankDeg : 0,
  );
  const centrelineErrorM = Math.abs(
    typeof runway.centrelineErrorM === 'number'
      ? runway.centrelineErrorM
      : typeof state.touchdownCentrelineErrorM === 'number'
        ? state.touchdownCentrelineErrorM
        : 0,
  );
  const notes = [];

  if (state.crashed) {
    const causeText = {
      terrain: 'terrain strike',
      stall: 'stall',
      'hard-landing': 'hard landing',
      overspeed: 'touchdown too fast',
      bank: 'banked touchdown',
    }[state.crashCause] || 'aircraft crashed';
    return {
      grade: 'CRASH',
      sinkRate,
      centrelineErrorM,
      bankDeg,
      notes: [`Crashed: ${causeText} — impact ${sinkRate.toFixed(1)} m/s.`],
    };
  }

  let grade = 'A';
  if (sinkRate > 6) {
    grade = 'D';
    notes.push(`Hard touchdown: sink rate ${sinkRate.toFixed(1)} m/s.`);
  } else if (sinkRate > 4) {
    grade = 'C';
    notes.push(`Firm touchdown: sink rate ${sinkRate.toFixed(1)} m/s.`);
  } else if (sinkRate > 2.5) {
    grade = 'B';
    notes.push(`A little firm: sink rate ${sinkRate.toFixed(1)} m/s.`);
  } else {
    notes.push(`Soft touchdown: sink rate ${sinkRate.toFixed(1)} m/s.`);
  }

  if (bankDeg > 20) {
    grade = grade === 'A' ? 'C' : grade === 'B' ? 'C' : grade;
    notes.push(`Wing low on touchdown: ${bankDeg.toFixed(0)}° bank.`);
  } else if (bankDeg > 10) {
    if (grade === 'A') grade = 'B';
    notes.push(`Slight bank on touchdown: ${bankDeg.toFixed(0)}°.`);
  }

  if (centrelineErrorM > 25) {
    grade = grade === 'A' ? 'C' : grade === 'B' ? 'C' : grade;
    notes.push(`Off centreline by ${centrelineErrorM.toFixed(0)} m.`);
  } else if (centrelineErrorM > 12) {
    if (grade === 'A') grade = 'B';
    notes.push(`Centreline error ${centrelineErrorM.toFixed(0)} m.`);
  }

  // A landing that was not a crash but the aircraft is not intact is a D.
  const dmg = state.damage || {};
  const worst = Math.max(dmg.engine || 0, dmg.controls || 0, dmg.skis || 0, dmg.fuelLeak || 0);
  if (worst > 0.7 && grade !== 'D') {
    grade = 'D';
    notes.push('Aircraft heavily damaged.');
  }

  return { grade, sinkRate, centrelineErrorM, bankDeg, notes };
}

export function gradeToScore(grade) {
  switch (grade) {
    case 'A': return 100;
    case 'B': return 80;
    case 'C': return 60;
    case 'D': return 40;
    case 'CRASH': return 0;
    default: return 0;
  }
}

// Small helper for the mission runner: is this landing good enough to count?
export function isAcceptableLanding(grade) {
  return grade === 'A' || grade === 'B' || grade === 'C';
}
