// Every tuning number in the game lives in this file.
// Times are in milliseconds. "len" values are starting word lengths before stamina.

export type Grade = 'S' | 'A' | 'B' | 'C' | 'MISS';
export type SetType = 'high' | 'fast' | 'back' | 'quick' | 'dump';
export type BlockRow = 'wrong' | 0 | 1 | 2 | 3;

export const CONFIG = {
  match: {
    setsToWin: 2, // best of three
    pointsPerSet: 15,
    winBy: 2,
  },

  grading: {
    sFraction: 0.5, // S: finished in under 50% of the window...
    sMaxTypos: 0, // ...with no typos
    aFraction: 0.75, // A: under 75% of the window...
    aMaxTypos: 1, // ...with at most one typo
    graceMs: 300, // C: finished within this long after the window closes
    reactionMs: { S: 180, A: 260, B: 350, C: 450 }, // single-key reaction grades
  },

  timing: {
    // Global pace: 1 is the design doc's speed. Higher is slower. Stretches word windows, set flights,
    // delays and pauses; reaction keys (flash, cover) keep their millisecond grades.
    pace: 1.4,
    paceOptions: { relaxed: 1.7, standard: 1.4, tournament: 1.0 } as Record<string, number>,
    bailRecoveryMs: 250, // Space costs this long before keys register again
    rallyStartDelayMs: 900, // pause before the serve words appear
    pointPauseMs: 1800, // pause after a point
    setPauseMs: 3500, // pause after a set
    staminaCap: 6, // most letters stamina can add
    tierOffsets: [0, 0, 0, 1], // per-rally difficulty tier, picked by the rally seed and shared by both players
  },

  serve: {
    windowMs: 4200,
    float: { len: 4 },
    jump: { len: 8 },
  },

  receive: {
    baseLen: 5,
    windowMs: 2400,
    jumpWindowFactor: 0.8, // jump serve shortens the receive window
    floatDrift: 0.5, // float serve makes letters drift (0..1)
    serveGradeLetters: { S: 2, A: 1, B: 0, C: 0, MISS: 0 } as Record<Grade, number>,
  },

  // Setter options. windowMs is the setter's window; flightMs is the time from release to the
  // hitter's take-off, which is the defender's stack time.
  sets: {
    high: { len: [2, 3], windowMs: 2400, flightMs: 2600, minPass: 'C', rare: false },
    fast: { len: [5, 6], windowMs: 2400, flightMs: 1250, minPass: 'B', rare: false },
    back: { len: [5, 6], windowMs: 2400, flightMs: 1250, minPass: 'B', rare: true },
    quick: { len: [7, 8], windowMs: 2000, flightMs: 450, minPass: 'A', rare: false },
    dump: { len: [3, 4], windowMs: 1800, flightMs: 0, minPass: 'A', rare: false },
  } as Record<SetType, { len: [number, number]; windowMs: number; flightMs: number; minPass: Grade; rare: boolean }>,
  rareLetters: 'jqxzkv',

  // Hitter lanes from the attacker's point of view. The setter stands in lane R.
  setLane: { high: 'L', fast: 'L', back: 'R', quick: 'M', dump: 'R' } as Record<SetType, 'L' | 'M' | 'R'>,

  block: {
    laneLen: 2,
    stackLen: 3,
    // Pressure from the pass: a clean pass delays the defender's lane words...
    laneDelayByPass: { S: 0, A: 0, B: 0, C: 0, MISS: 0 } as Record<Grade, number>,
    // ...and a poor pass gives the defender more stack time.
    flightBonusByPass: { S: 0, A: 0, B: 300, C: 600, MISS: 0 } as Record<Grade, number>,
  },

  spike: {
    baseLen: 5,
    windowBySetGrade: { S: 3000, A: 2700, B: 2300, C: 1900, MISS: 0 } as Record<Grade, number>,
    lettersPerStack: 1, // each stack in the hitter's lane adds a letter and closes a zone
    wrongCommitLetters: -1, // a wrong commit shortens the spike word
    abandonBonusMs: 500, // blockers caught moving after a bail: window grows
    abandonRecentMs: 700, // a bail this close to take-off counts as "caught moving"
  },

  overdrive: {
    offerBelowFraction: 0.5, // finishing the spike word this early offers a bonus word
    len: 4,
    startWithinMs: 700, // start typing the bonus within this long, or the grade is banked
    windowMs: 1500,
  },

  flash: { windowMs: 450 }, // contact flash: graded by grading.reactionMs
  // Reads (milestone 3). A setter or hitter on pace for a clean grade hides their tell until the
  // last letter or so; a slow or sloppy one shows it as soon as they lock a word.
  tells: {
    setCleanFraction: 0.75, // projected finish under this share of the window (and <= 1 typo) hides the lean
    spikeCleanFraction: 0.5, // hitters only stay square on S pace
    revealLettersLeft: 1, // a hidden tell shows when this many letters remain (about the last 150 ms)
  },
  feint: {
    len: 2, // the fake is a two-letter word offered beside the sets
    windowFraction: 0.6, // ...and must be typed early, inside this share of the shortest set window
    spikeWindowCost: 0.2, // using it cuts the hitter's spike window by this share
  },
  cover: { windowMs: 220 }, // cover letter after a stuff block: a tighter reaction

  dig: {
    baseLen: 4,
    windowMs: 1900,
    spikeGradeLetters: { S: 2, A: 1, B: 0, C: 0, MISS: 0 } as Record<Grade, number>, // power lengthens the dig word
    placementWindowCut: { S: 500, A: 250, B: 0, C: 0, MISS: 0 } as Record<Grade, number>, // precise placement shortens the window
    overdriveLetters: 1,
    overdriveDrift: 0.6,
    softTouchLetters: -2, // a soft touch gives the blocking side an easy dig
    softTouchWindowBonus: 800,
    tipLen: 3, // setter dump: short word...
    tipLateMs: 450, // ...that appears late
  },

  freeBallPass: 'A' as Grade,
  coverPass: 'C' as Grade,

  flow: { max: 100, perS: 12, perRead: 15, perMiss: 15 },

  // Block odds in percent: [stuff, soft touch, tooled, clean through]
  blockOdds: {
    wrong: [2, 8, 5, 85],
    0: [5, 15, 10, 70],
    1: [12, 23, 10, 55],
    2: [22, 30, 10, 38],
    3: [35, 33, 10, 22],
  } as Record<string, [number, number, number, number]>,
  spikeGradeShift: { S: 8, A: 4, B: 0, C: -8, MISS: 0 } as Record<Grade, number>, // stuff -> through
  flashShift: { S: 8, A: 4, B: 0, C: -4, MISS: -8 } as Record<Grade, number>, // through -> stuff
  overdriveShift: 5, // stuff -> through
  oddsMin: 2,
  stuffMax: 60,

  // Zones on the defending court, in the attacker's frame: column L/M/R, row 1 short, 2 deep.
  // When a block is in a lane, its stacks close zones in this order.
  zones: ['L1', 'M1', 'R1', 'L2', 'M2', 'R2'] as const,
  zoneCloseOrder: {
    L: ['L1', 'L2', 'M1'],
    M: ['M1', 'M2', 'L1'],
    R: ['R1', 'R2', 'M1'],
  } as Record<'L' | 'M' | 'R', string[]>,

  bot: {
    easy: { cps: 3.2, typoRate: 0.08, reactionMs: 330, earlyCommit: 0.25, readSkill: 0.3, overdrive: 0.1, feint: 0.05, tellRead: 0.35 },
    normal: { cps: 4.6, typoRate: 0.05, reactionMs: 250, earlyCommit: 0.35, readSkill: 0.55, overdrive: 0.35, feint: 0.15, tellRead: 0.6 },
    hard: { cps: 6.5, typoRate: 0.02, reactionMs: 190, earlyCommit: 0.45, readSkill: 0.8, overdrive: 0.6, feint: 0.25, tellRead: 0.85 },
  },
};

export type Config = typeof CONFIG;
export type Lane = 'L' | 'M' | 'R';
export const GRADE_ORDER: Grade[] = ['S', 'A', 'B', 'C', 'MISS'];
export const gradeAtLeast = (g: Grade, min: Grade) => GRADE_ORDER.indexOf(g) <= GRADE_ORDER.indexOf(min);
