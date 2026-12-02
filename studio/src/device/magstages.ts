/* Staged compass calibration: one axis at a time.
   A stage counts only while the board turns mostly about its `axis`, and fills 24 bins as the
   board turns about that axis (angle integrated from the gyro). */
export const BINS = 24;
export const NEED = 15;          // bins needed to finish a stage (~60 %)
export const SPIN_MIN = 4;       // °/s: slower than this isn't counted as turning
export const SPIN_SHARE = 0.5;   // fraction of the turn rate that must be about the stage axis

export interface MagStage { axis: 0 | 1 | 2; title: string; hint: string }

export const MAG_STAGES: MagStage[] = [
  { axis: 2, title: 'Turn about Z', hint: 'Turn the board about its Z axis (flat, like a record on a turntable) through a full turn, slowly and steadily.' },
  { axis: 0, title: 'Turn about X', hint: 'Turn the board about its X axis through a full turn, like rolling it along the table.' },
  { axis: 1, title: 'Turn about Y', hint: 'Turn the board about its Y axis through a full turn, like a see-saw.' },
];

export const emptyBins = (): boolean[] => new Array(BINS).fill(false);
export const binsDone = (b: boolean[] | undefined) => (b ? b.filter(Boolean).length : 0) >= NEED;
