// Built-in workouts, in Intentio's JSON format (see workouts.js). Power is % of FTP.
export const LIBRARY = [
  {
    id: 'free-ride',
    name: 'Free ride',
    description: 'Just ride: hold a grade (the trainer feels like that hill), fixed watts, or no resistance control. Change it any time with − and +. Press End to save.',
    steps: [{ minutes: 240, free: true, label: 'Free ride' }],
  },
  {
    id: 'endurance-45',
    name: 'Endurance 45',
    description: 'Steady zone 2 ride with a few short cadence lifts.',
    steps: [
      { minutes: 8, from: 45, to: 68, label: 'Warm up' },
      { repeat: 3, steps: [
        { minutes: 9, power: 68 },
        { minutes: 1, power: 75, label: 'Cadence lift' },
      ] },
      { minutes: 7, from: 65, to: 45, label: 'Cool down' },
    ],
  },
  {
    id: 'hr-z2-60',
    name: 'Zone 2 by heart rate (60)',
    description: 'ERG steers power to keep your heart rate in zone 2. Set threshold or max HR first.',
    steps: [
      { minutes: 10, from: 45, to: 65, label: 'Warm up' },
      { minutes: 45, hrZone: 2 },
      { minutes: 5, from: 60, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'sweet-spot-3x10',
    name: 'Sweet spot 3×10',
    description: 'Three 10-minute blocks at 90% FTP with 5 minutes easy between.',
    steps: [
      { minutes: 10, from: 45, to: 75, label: 'Warm up' },
      { repeat: 3, steps: [
        { minutes: 10, power: 90 },
        { minutes: 5, power: 55, label: 'Recover' },
      ] },
      { minutes: 5, from: 60, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'threshold-2x20',
    name: 'Threshold 2×20',
    description: 'The classic: two 20-minute blocks just under FTP.',
    steps: [
      { minutes: 12, from: 45, to: 80, label: 'Warm up' },
      { minutes: 20, power: 97 },
      { minutes: 6, power: 55, label: 'Recover' },
      { minutes: 20, power: 97 },
      { minutes: 7, from: 60, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'vo2-5x3',
    name: 'VO2 max 5×3',
    description: 'Five hard 3-minute efforts at 115% with equal recovery.',
    steps: [
      { minutes: 10, from: 45, to: 75, label: 'Warm up' },
      { seconds: 30, power: 110, label: 'Opener' },
      { minutes: 3, power: 55, label: 'Recover' },
      { repeat: 5, steps: [
        { minutes: 3, power: 115 },
        { minutes: 3, power: 50, label: 'Recover' },
      ] },
      { minutes: 8, from: 60, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'vo2-30-30',
    name: 'VO2 max 30/30s',
    description: 'Three sets of 10 × 30 s hard at 130% with 30 s easy. Short enough to stay on top of, long enough in total to push your aerobic ceiling.',
    steps: [
      { minutes: 10, from: 45, to: 75, label: 'Warm up' },
      { repeat: 3, steps: [
        { repeat: 10, steps: [
          { seconds: 30, power: 130, label: 'Hard' },
          { seconds: 30, power: 50, label: 'Easy' },
        ] },
        { minutes: 5, power: 50, label: 'Recover' },
      ] },
      { minutes: 5, from: 60, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'anaerobic-6x1',
    name: 'Anaerobic 6×1 min',
    description: 'Six 1-minute efforts at 150% with 4 minutes easy. Builds the punch for short climbs and surges.',
    steps: [
      { minutes: 12, from: 45, to: 75, label: 'Warm up' },
      { repeat: 6, steps: [
        { minutes: 1, power: 150, label: 'Hard: hold it' },
        { minutes: 4, power: 50, label: 'Recover' },
      ] },
      { minutes: 8, from: 60, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'sprints-8x12',
    name: 'Sprints 8×12 s',
    description: 'Eight all-out 12-second sprints with full recovery. ERG lets go for each sprint: shift to a big gear, jump out of the saddle and go.',
    steps: [
      { minutes: 12, from: 45, to: 70, label: 'Warm up' },
      { repeat: 8, steps: [
        { seconds: 12, free: true, label: 'SPRINT! all out' },
        { minutes: 3, seconds: 48, power: 50, label: 'Recover' },
      ] },
      { minutes: 8, from: 60, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'ramp-test',
    name: 'Ramp test (FTP)',
    test: 'ramp',
    description: 'Power rises 6% of FTP every minute until you can’t hold it. The test ends when your power drops off (or press End). Your new FTP is 75% of your best minute, and you can apply it from the summary.',
    steps: [
      { minutes: 5, power: 45, label: 'Warm up' },
      { minutes: 1, power: 50, label: 'Get ready' },
      ...Array.from({ length: 25 }, (_, i) => ({ minutes: 1, power: 50 + 6 * (i + 1), label: `Step ${i + 1}` })),
      { minutes: 5, power: 35, label: 'Cool down' },
    ],
  },
  {
    id: 'hr-drift-test',
    name: 'HR drift test (aerobic endurance)',
    description: 'Ten minutes easy, then an hour dead steady at endurance power with your heart rate strap on. The summary shows how far your heart rate drifted against your power. Under 5% means solid aerobic fitness at that power. Repeat every few weeks at the same watts and watch the drift fall.',
    source: { title: 'Joe Friel / TrainingPeaks: Aerobic endurance and decoupling', url: 'https://www.trainingpeaks.com/blog/aerobic-endurance-and-decoupling/' },
    steps: [
      { minutes: 10, power: 55, label: 'Warm up' },
      { minutes: 60, power: 70, label: 'Steady: keep it smooth' },
      { minutes: 5, power: 45, label: 'Cool down' },
    ],
  },
  {
    id: 'erg-check',
    name: 'Quick ERG check (5 min)',
    description: 'Short test that the trainer follows targets: steps, a ramp and a free-ride section.',
    steps: [
      { minutes: 1, power: 50 },
      { minutes: 1, power: 80 },
      { minutes: 1, from: 60, to: 100 },
      { minutes: 1, free: true, label: 'Free ride (ERG off)' },
      { minutes: 1, power: 50, label: 'Cool down' },
    ],
  },
  // Bot races: rivals sized to your FTP on a road with two climbs and an uphill finish.
  // The trainer follows the road's grade; your speed comes from your watts.
  ...[['race-6mi', 'Sprint race · 6 mi', 9656, 'Short and sharp: about 15 to 20 minutes. Go with the attacks and save something for the uphill finish.'],
    ['race-12mi', 'Road race · 12 mi', 19312, 'About 30 to 40 minutes against five rivals around your FTP. Sit in the draft, follow the climbers, sprint up the final kick.'],
    ['race-25mi', 'Long race · 25 mi', 40234, 'An hour or more. Pace it like a real race: the rivals attack, then pay for it.']]
    .map(([id, name, distance, description]) => ({ id, name, description, group: 'Bot races', race: { distance }, steps: [{ minutes: 300, free: true, label: 'Race' }] })),
];
