// Norwegian-method workouts (Olav Aleksander Bu's group: Blummenfelt, Iden, Stornes).
// They steer by blood lactate; without a meter, these use %FTP for ERG plus an
// HR cap (% of max HR) that eases power off if heart rate drifts too high.
// Ranges from Triathlete's "Norwegian Method Lite": easy 65–75% FTP (≤ 78–80% HRmax,
// ~2 mmol), medium threshold 80–85% FTP (80–84% HRmax, 2–3 mmol), hard threshold
// 86–90% FTP (85–87% HRmax, 3–4 mmol).

const TRI = { title: 'Triathlete: How to Train Like a Norwegian (Without the Blood)', url: 'https://www.triathlete.com/training/how-to-train-like-a-norwegian-without-the-blood/' };
const TP_COACH = { title: 'TrainingPeaks: The Norwegian Method behind world-champion triathletes', url: 'https://www.trainingpeaks.com/coach-blog/norwegian-training-method-world-champion-triathletes/' };
const TP_FITZ = { title: 'TrainingPeaks (Matt Fitzgerald): The Norwegian Training Method', url: 'https://www.trainingpeaks.com/blog/the-norwegian-training-method/' };
const BIKETIPS = { title: 'BikeTips: Norwegian Method for Cyclists, How Double Threshold Works', url: 'https://biketips.com/norwegian-method-for-cyclists/' };
const STORNES = { title: 'InsideHook: 6 Training Secrets From Casper Stornes', url: 'https://www.insidehook.com/fitness/training-secrets-casper-stornes-ironman-champion' };

const MEDIUM = { power: 83, hrCap: 84, label: 'Medium threshold' };   // 2–3 mmol
const HARD = { power: 88, hrCap: 87, label: 'Hard threshold' };       // 3–4 mmol
const warm = (min = 15) => [{ minutes: min - 5, from: 45, to: 68, label: 'Warm up' }, { minutes: 5, power: 70, label: 'Warm up' }];
const cool = (min = 10) => [{ minutes: min, from: 60, to: 40, label: 'Cool down' }];
const easy = (minutes, label = 'Easy') => ({ minutes, power: 55, label });
const set = (repeat, work, rest) => ({ repeat, steps: [work, rest] });

export const NORWEGIAN = [
  {
    id: 'nm-4x10-medium', name: 'NM 4×10 min medium threshold',
    description: 'Double-threshold morning session: long, controlled intervals at 2–3 mmol (80–85% FTP, HR capped at 84% of max). Never chase power; stay smooth.',
    source: TRI,
    steps: [...warm(), set(4, { minutes: 10, ...MEDIUM }, easy(5, 'Recover')), ...cool()],
  },
  {
    id: 'nm-10x1-hard', name: 'NM 10×1 min hard threshold',
    description: 'Double-threshold afternoon session: short reps at 3–4 mmol (86–90% FTP, HR cap 87% of max) with 1 min easy. Controlled, not all-out.',
    source: TRI,
    steps: [...warm(), set(10, { minutes: 1, ...HARD }, easy(1, 'Recover')), ...cool()],
  },
  {
    id: 'nm-3x15-medium', name: 'NM 3×15 min medium threshold',
    description: 'Week-2 morning session: three long blocks at 2–3 mmol with 10 min easy between.',
    source: TRI,
    steps: [...warm(), set(3, { minutes: 15, ...MEDIUM }, easy(10, 'Recover')), ...cool()],
  },
  {
    id: 'nm-20x30-hard', name: 'NM 20×30 s hard threshold',
    description: 'Week-2 afternoon session: 30 s on, 30 s easy, at hard threshold. The short rest keeps lactate steady rather than spiking.',
    source: TRI,
    steps: [...warm(), set(20, { seconds: 30, ...HARD }, { seconds: 30, power: 55, label: 'Easy' }), ...cool()],
  },
  {
    id: 'nm-4x12-medium', name: 'NM 4×12 min medium threshold',
    description: 'Week-3 morning session: four 12 min blocks at 2–3 mmol with 6 min easy.',
    source: TRI,
    steps: [...warm(), set(4, { minutes: 12, ...MEDIUM }, easy(6, 'Recover')), ...cool()],
  },
  {
    id: 'nm-20x40-hard', name: 'NM 20×40 s hard threshold',
    description: 'Week-3 afternoon session: 40 s on, 40 s easy, at hard threshold.',
    source: TRI,
    steps: [...warm(), set(20, { seconds: 40, ...HARD }, { seconds: 40, power: 55, label: 'Easy' }), ...cool()],
  },
  {
    id: 'nm-iden-8x6', name: 'Iden 8×6 min threshold',
    description: 'Gustav Iden’s version of the group’s staple: 8 × 6 min where the others did 6, with short 1–2 min recoveries. Targets here are hard threshold (88% FTP, HR cap 87%); try the 6-rep version first.',
    source: TP_COACH,
    steps: [...warm(), set(8, { minutes: 6, ...HARD }, easy(1.5, 'Recover')), ...cool()],
  },
  {
    id: 'nm-group-6x6', name: 'NM 6×6 min threshold (group version)',
    description: 'The standard Norwegian squad session that Iden extended to 8 reps: 6 × 6 min at threshold with 1.5 min easy.',
    source: TP_COACH,
    steps: [...warm(), set(6, { minutes: 6, ...HARD }, easy(1.5, 'Recover')), ...cool()],
  },
  {
    id: 'nm-10x3-from-1000s', name: 'NM 10×3 min (from 10×1000 m)',
    description: 'Bike version of the Ingebrigtsen-style 10 × 1000 m at threshold with 1 min rest: 10 × 3 min at hard threshold, 1 min easy. Adapted from a run session.',
    source: TP_FITZ,
    steps: [...warm(), set(10, { minutes: 3, ...HARD }, easy(1, 'Recover')), ...cool()],
  },
  {
    id: 'nm-20x1-from-400s', name: 'NM 20×1 min (from 20×400 m)',
    description: 'Bike version of 20 × 400 m at threshold with 30 s rest: 20 × 1 min at hard threshold, 30 s easy. Adapted from a run session.',
    source: TP_FITZ,
    steps: [...warm(), set(20, { minutes: 1, ...HARD }, { seconds: 30, power: 55, label: 'Easy' }), ...cool()],
  },
  {
    id: 'nm-biketips-5x8', name: 'Double threshold AM: 5×8 min',
    description: 'Cycling double-threshold morning set: 5 × 8 min at 88–92% FTP (about 2–2.5 mmol) with 2–3 min very easy. A little punchier than the Triathlete ranges; HR capped at 85% of max.',
    source: BIKETIPS,
    steps: [...warm(20), set(5, { minutes: 8, power: 90, hrCap: 85, label: 'Threshold' }, easy(2.5, 'Very easy')), ...cool()],
  },
  {
    id: 'nm-biketips-10x3', name: 'Double threshold PM: 10×3 min',
    description: 'Cycling double-threshold afternoon set: 10 × 3 min at 92–94% FTP (about 2.5–3 mmol) with 75 s easy. HR cap 87% of max.',
    source: BIKETIPS,
    steps: [...warm(), set(10, { minutes: 3, power: 93, hrCap: 87, label: 'Threshold' }, { seconds: 75, power: 55, label: 'Easy' }), ...cool()],
  },
  {
    id: 'nm-stornes-long-threshold', name: 'Stornes-style long threshold ride (80 min)',
    description: 'Casper Stornes describes a 70–80 min hard threshold ride as his Tuesday key session. The structure is our interpretation: 3 × 15 min medium threshold rising to hard, 3 min easy between.',
    source: STORNES,
    steps: [...warm(), set(3, { minutes: 15, from: 82, to: 88, hrCap: 86, label: 'Threshold, building' }, easy(3, 'Recover')), ...cool(10)],
  },
  {
    id: 'nm-easy-90', name: 'NM easy 90 min (below LT1)',
    description: 'The volume the Norwegians are known for: truly easy, below LT1 (~2 mmol): 65–75% FTP with HR capped at 79% of max. Slow down rather than let HR drift.',
    source: TRI,
    steps: [{ minutes: 10, from: 45, to: 68, label: 'Warm up' }, { minutes: 75, power: 70, hrCap: 79, label: 'Easy, below LT1' }, { minutes: 5, from: 60, to: 45, label: 'Cool down' }],
  },
  {
    id: 'nm-easy-3h', name: 'NM long easy ride (3 h)',
    description: 'Weekend long ride from the same plan (3–4 h): 68% FTP, HR capped at 79% of max.',
    source: TRI,
    steps: [{ minutes: 10, from: 45, to: 65, label: 'Warm up' }, { minutes: 165, power: 68, hrCap: 79, label: 'Easy, below LT1' }, { minutes: 5, from: 60, to: 45, label: 'Cool down' }],
  },
].map((w) => ({ ...w, group: 'Norwegian method' }));
