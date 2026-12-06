// Triathlon / Ironman bike sessions from published coaching articles.
// Where a source gives zones or perceived effort instead of %FTP, the mapping
// used is stated in the description (Zone 2 ≈ 68%, Zone 3 ≈ 83%, Zone 4 ≈ 97% FTP).

const TRI_SS = { title: 'Triathlete: One-Hour Workout, Sweet Spot Bike Intervals (coach Tristen Rogers)', url: 'https://www.triathlete.com/training/workouts/one-hour-workout-sweet-spot-bike-intervals-2/' };
const T220_FTP = { title: '220 Triathlon: FTP-boosting turbo session', url: 'https://www.220triathlon.com/training/bike-training/functional-threshold-power-boosting-ftp-turbo-training-session/' };
const T220_PACE = { title: '220 Triathlon: Bike interval session, how to pace the bike leg', url: 'https://www.220triathlon.com/training/bike-training/bike-interval-training-session-how-to-pace-the-bike-leg' };
const T220_703 = { title: '220 Triathlon: 8 essential Ironman 70.3 training sessions', url: 'https://www.220triathlon.com/training/long-distance/8-essential-ironman-703-training-sessions/' };
const FLJUGA = { title: 'FLJUGA (Tom Baldwin): Ironman 70.3 Bike Training, 10 Key Sessions', url: 'https://pelican-grouse-85e2.squarespace.com/blog/ironman-70-3-bike-workouts' };

const Z1 = 55, Z2 = 68, Z3 = 83, Z4 = 97;
const spin = (minutes, label = 'Easy spin') => ({ minutes, power: Z1, label });
const wu15 = [{ minutes: 15, from: 45, to: 65, label: 'Warm up, easy spin' }];
const cd10 = [{ minutes: 10, from: 60, to: 40, label: 'Cool down' }];

export const TRI = [
  {
    id: 'tri-ss-hour', name: 'Sweet spot hour (Tristen Rogers)',
    description: '3 × 1 min openers at 90%, then 4 × (5 min lower sweet spot 85% + 5 min upper 90%) in two blocks. Exact %FTP from the article.',
    source: TRI_SS,
    steps: [
      { minutes: 5, from: 50, to: 60, label: 'Warm up' },
      { repeat: 3, steps: [{ minutes: 1, power: 90, label: 'Opener' }, { minutes: 1, power: 55, label: 'Easy' }] },
      { repeat: 2, steps: [{ minutes: 5, power: 85, label: 'Lower sweet spot' }, { minutes: 5, power: 90, label: 'Upper sweet spot' }] },
      { minutes: 5, power: 50, label: 'Recover' },
      { repeat: 2, steps: [{ minutes: 5, power: 85, label: 'Lower sweet spot' }, { minutes: 5, power: 90, label: 'Upper sweet spot' }] },
      { minutes: 4, from: 50, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'tri-ss-pyramid', name: 'Sweet spot pyramid 3-5-7-9-7-5-3',
    description: 'FTP builder: efforts of 3, 5, 7, 9, 7, 5 and 3 min at sweet spot (83–97% FTP, set at 90%), 90–100 rpm, with 1–3 min easy at 80 rpm. Cadence-drill warm-up.',
    source: T220_FTP,
    steps: [
      { minutes: 3, power: 50, label: 'Easy, 90 rpm' },
      { minutes: 3, power: 60, label: 'Moderate, 95→105 rpm' },
      { minutes: 1, power: 68, label: 'Vigorous, 110 rpm' },
      { seconds: 30, power: 70, label: 'Spin-up 120–130 rpm' },
      { seconds: 150, power: 50, label: 'Easy, 80–90 rpm' },
      ...[[3, 1], [5, 2], [7, 3], [9, 3], [7, 2], [5, 1], [3, 0]].flatMap(([on, off]) => [
        { minutes: on, power: 90, label: `${on} min sweet spot, 90–100 rpm` },
        ...(off ? [{ minutes: off, power: 52, label: 'Easy, 80 rpm' }] : []),
      ]),
      { minutes: 8, from: 55, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'tri-race-pace-2x30', name: 'Race pace 2×30 min with openers',
    description: 'Learn to pace the bike leg: 2 min moderate + 2 min max to open up, then 30 min at race pace (85–90% FTP, set at 87%); 12 min easy; repeat. For Ironman, ride both blocks as one solid hour.',
    source: T220_PACE,
    steps: [
      { minutes: 10, from: 45, to: 65, label: 'Warm up, 80–90 rpm' },
      { minutes: 2, power: 75, label: 'Moderate' }, { minutes: 2, power: 120, label: 'Max effort' },
      { minutes: 30, power: 87, label: 'Race pace' },
      { minutes: 12, power: 50, label: 'Easy' },
      { minutes: 2, power: 75, label: 'Moderate' }, { minutes: 2, power: 120, label: 'Max effort' },
      { minutes: 30, power: 87, label: 'Race pace' },
      { minutes: 5, from: 55, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'tri-703-intervals', name: '70.3 bike intervals (75 min)',
    description: '2 × (12 min at race pace + 3 min steady), then 6 × (2 min hard with cadence +10 rpm, 1 min standing climb, 2 min steady). The article uses perceived effort: PE 8 ≈ 85%, PE 8–9 ≈ 95%, PE 9 ≈ 105%, PE 6 ≈ 65% FTP.',
    source: T220_703,
    steps: [
      { minutes: 8, from: 45, to: 65, label: 'Warm up, build cadence' },
      { repeat: 2, steps: [{ minutes: 12, power: 85, label: 'Race pace (PE 8)' }, { minutes: 3, power: 65, label: 'Steady (PE 6)' }] },
      { repeat: 6, steps: [
        { minutes: 2, power: 95, label: 'Hard, cadence +10 rpm (PE 8–9)' },
        { minutes: 1, power: 105, label: 'Standing climb (PE 9)' },
        { minutes: 2, power: 65, label: 'Steady (PE 6)' },
      ] },
      { minutes: 5, from: 55, to: 40, label: 'Cool down' },
    ],
  },
  {
    id: 'tri-broken-tempo', name: 'Broken tempo 3×20 min',
    description: '3 × 20 min in Zone 3 (≈ 83% FTP) with 5 min easy spin: the core 70.3 race-specific endurance session.',
    source: FLJUGA,
    steps: [...wu15, { repeat: 3, steps: [{ minutes: 20, power: Z3, label: 'Tempo (Zone 3)' }, spin(5)] }, ...cd10],
  },
  {
    id: 'tri-2x15-threshold', name: 'Threshold 2×15 min',
    description: '2 × 15 min in Zone 4 (≈ 97% FTP) with 6 min easy spin. Raises the ceiling so race pace feels easier.',
    source: FLJUGA,
    steps: [...wu15, { minutes: 15, power: Z4, label: 'Threshold (Zone 4)' }, spin(6), { minutes: 15, power: Z4, label: 'Threshold (Zone 4)' }, ...cd10],
  },
  {
    id: 'tri-progression', name: 'Progression into threshold',
    description: '30 min Zone 2 → 20 min Zone 3 → 10 min Zone 4, without a break: practise getting stronger as the ride goes on.',
    source: FLJUGA,
    steps: [...wu15, { minutes: 30, power: Z2, label: 'Endurance (Zone 2)' }, { minutes: 20, power: Z3, label: 'Tempo (Zone 3)' }, { minutes: 10, power: Z4, label: 'Threshold (Zone 4)' }, ...cd10],
  },
  {
    id: 'tri-endurance-tempo-finish', name: 'Endurance with tempo finish (2½ h)',
    description: '90 min Zone 2 then 30 min Zone 3: race-pace work on tired legs, like the back half of a 70.3 bike.',
    source: FLJUGA,
    steps: [...wu15, { minutes: 90, power: Z2, label: 'Endurance (Zone 2)' }, { minutes: 30, power: Z3, label: 'Tempo finish (Zone 3)' }, ...cd10],
  },
  {
    id: 'tri-threshold-into-tempo', name: 'Threshold repeats into tempo',
    description: '2 × 8 min Zone 4 (4 min easy between), then straight into 40 min Zone 3: hold race pace after hard efforts.',
    source: FLJUGA,
    steps: [...wu15, { minutes: 8, power: Z4, label: 'Threshold (Zone 4)' }, spin(4), { minutes: 8, power: Z4, label: 'Threshold (Zone 4)' }, { minutes: 40, power: Z3, label: 'Tempo (Zone 3)' }, ...cd10],
  },
  {
    id: 'tri-alternating', name: 'Alternating tempo / threshold 5×10',
    description: '5 × (5 min Zone 3 + 5 min Zone 4), continuous: 50 min of surges and settling, like hills and wind on race day.',
    source: FLJUGA,
    steps: [...wu15, { repeat: 5, steps: [{ minutes: 5, power: Z3, label: 'Tempo (Zone 3)' }, { minutes: 5, power: Z4, label: 'Threshold (Zone 4)' }] }, ...cd10],
  },
].map((w) => ({ ...w, group: 'Ironman / tri' }));
