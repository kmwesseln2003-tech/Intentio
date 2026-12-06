# Intentio

A personal structured-workout player for indoor cycling. Runs in the browser and talks to a
smart trainer (Wahoo KICKR CORE) and heart rate strap (Polar) over Bluetooth.

## Where it runs

- **Computer / Android:** Chrome or Edge.
- **iPad / iPhone:** the free [Bluefy](https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055)
  browser. Safari does not support Web Bluetooth.

The page must be served over HTTPS (or `localhost`) for Bluetooth to work.

## Status

- [x] Step 1: connect trainer + HR monitor, show live power / cadence / speed / heart rate
- [x] Step 2: ERG mode (set target watts)
- [x] Step 3: workout player
- [x] Step 4: save rides, export .fit, in-app workout builder

## Using it

1. Wake the trainer by pedaling, and wear the HR strap (it needs skin contact to show up).
2. Close the Wahoo or Zwift apps on other devices: a trainer accepts only a limited number of Bluetooth connections.
3. Tap **Connect** next to Trainer, pick the KICKR, then do the same for Heart rate.

4. In the ERG box, tap **Turn on**. The trainer holds the target watts no matter your cadence or gear.
   Use −25/−5/+5/+25 or type a number. **Turn off** switches to a flat-road free ride.

5. Set your **FTP**, pick a workout (or **Import** a Zwift `.zwo` or Intentio `.json` file) and press **Start**.
   ERG follows each interval automatically. Use −/+ to make the whole workout 5% easier or harder,
   Back/Skip to move between intervals. The timer pauses when you stop pedaling.

6. Rides of a minute or more are saved on the device under **Ride history**. Tap **Export .fit**
   (on iPad this opens the share sheet: choose *Save to Files*), then upload it at
   Garmin Connect → Import Data, or to Strava. Rides are stored in this browser only, so export the ones you want to keep.

### Heart rate

Set **Threshold HR** (or just **Max HR**, and Intentio estimates threshold as 88% of it) next to FTP.
The heart rate tile then shows your zone, rides record time in each zone, and Ride history shows
aerobic efficiency (watts per heartbeat) and drift for rides of 30+ minutes, plus the trend over recent rides.
**Heart rate** steps (in the builder, or `{ "minutes": 45, "hrZone": 2 }` in JSON) let ERG steer power
in small steps to keep your heart rate in that zone.

### Smarter ERG

- If cadence drops under 50 rpm for 3 s, the target halves until you're back above 70 rpm, then eases back in.
- After a pause (or auto-pause), power ramps back from 60% over 15 s.
- **Calibrate** runs a spin-down on trainers that support it over FTMS (the button only appears if yours does).

### Courses (GPX)

Setup → Courses → **Import .gpx** loads any course with elevation: export the GPX from a Strava route,
Ride with GPS, Garmin Connect course, or a race website. Elevation is resampled every 10 m and smoothed
over 100 m, then the grade at your position drives the trainer:

- **Simulation:** the KICKR sets resistance from the grade (FTMS simulation), and you move along the
  course at the speed it reports. **Difficulty** scales the grade (50% feels like Zwift's default).
- **ERG by grade:** holds a steady effort (% of FTP) that rises 6% per 1% of climb and drops on descents.

The Ride tab shows the grade, distance done and to go, climbing, the next 2 km (or mile) and the whole
course. Rides save with altitude and total ascent in the .fit, with auto laps every 10 km or 5 mi.

**Course views.** While riding a course, switch between **Profile**, **Map** and **3D** (the choice is
remembered). Map shows the route from above with the ridden part in orange and a moving dot; 3D is a
chase cam over real terrain that turns with the road. Both have the grade, distance and climbing on top,
and a Satellite/Street switch. Choosing Map or 3D goes full screen with watts, rpm, heart rate, speed and
ride time on top (✕ returns to the normal layout; ⤢ goes full screen again). Pinch or use − / + to zoom;
the zoom is remembered for each view. A strip along the bottom shows the elevation for about the next 3 minutes. No account or API key is needed: imagery comes from Esri World Imagery /
World Street Map and terrain from AWS Terrain Tiles, drawn with [MapLibre GL](https://maplibre.org/)
(vendored in `vendor/maplibre`, BSD-3). The map needs an internet connection; without one, or for
courses without coordinates (the built-in sample, or GPX imported before this feature: import again),
the ride uses the elevation profile.

**Scenery.** In 3D the route is drawn as a real road (asphalt, white edges, dashed centre line) with grass
verges, roadside trees in groves and open stretches, and a post every mile or km. The trees are made up
(the same for a course every time), not taken from map data. Turn it off in Setup → Course scenery.

**Google 3D.** With your own Google Maps key (Setup → Course scenery has the steps), a **Google 3D**
button rides the course through Google's Photorealistic 3D Tiles: real buildings, trees and hills, with a
faint blue line on the road ahead. Each time the view opens counts as one Map Tiles API "root tileset"
request (Google's free allowance is about 1,000 a month, and one lasts up to 3 hours). The key is kept on
the device (and in backups), never in the repo. If the key fails, the ride drops back to the regular 3D
view and says why. Drawn with three.js and 3d-tiles-renderer, bundled into `vendor/tiles3d`
(`scripts/vendor/build-tiles3d.sh` rebuilds it).

### Ramp test and Norwegian-method workouts

- **Ramp test (FTP):** power rises 6% of FTP each minute. It ends by itself when your power drops off (or press
  End), then the summary shows your new FTP (75% of your best minute) with a button to apply it, which
  updates your zones.
- **Norwegian method** group in the workout list: double-threshold sessions (e.g. 4×10 min medium + 10×1 min
  hard), Iden's 8×6 min, 10×3 and 20×1 min adapted from the Ingebrigtsen 1000 m / 400 m sessions, a
  Stornes-style long threshold ride, and easy below-LT1 rides. Each shows its source. Without a lactate meter,
  steps use %FTP plus an **HR cap** (% of max HR): if your heart rate sits above the cap, ERG eases power
  off 2% at a time, and brings it back when HR settles. Set your max HR in settings to use the caps.

### Ironman / tri workouts

An **Ironman / tri** group in the workout list has sessions from Triathlete (Tristen Rogers' sweet-spot hour),
220 Triathlon (sweet-spot pyramid, 2×30 min race pace, 70.3 intervals) and FLJUGA (tempo, threshold and
progression sessions). Each links to its source; where a source uses zones or perceived effort, the %FTP
mapping is in the description.

### Racing a course

- **Climbs** are found automatically. A banner counts down to the next one ("Climb 2 of 5 in 0.6 mi: 1.1 mi
  at 4.5%") and shows progress to the top while you're on it. Orange marks on the profiles show where they are.
- **Race pace** (Setup → Courses): enter the watts you'd hold on the flat (about 75% of FTP for a 70.3).
  The plan adds up to 15% on climbs and eases off on descents. The watts tile is coloured against it, ERG mode
  follows it, and the ride shows a predicted finish time. The course list shows climbs and a predicted time.
  Set your weight in Setup for better predictions.
- **Ghost:** your fastest earlier ride of the same course rides along (grey dot on the map and profiles),
  with the time gap shown.
- **Riders** (Setup → Riders, or tap the name in the header): each rider has their own settings, workouts,
  rides, progress and ghosts. Courses are shared. Your data from before riders existed is "Rider 1".
- **Audio cues** (Setup → Audio cues): spoken heads-up 10 s before each workout interval and before each
  climb, plus beeps. Works in Bluefy after you tap Start.

### Progress and backup

The **Progress** tab shows fitness (CTL), fatigue (ATL) and form (TSB) from the TSS of your rides, weekly
TSS, power bests (5 s to 60 min, all time and last 6 weeks), an FTP estimate from your best 20 minutes,
FTP history, and the ride history. **Setup → Backup** saves everything (rides, courses you imported,
workouts, settings) to one file you can keep in Files or iCloud Drive, and restores it on any device.

### Offline

The app caches itself, so once it has loaded it opens without a connection in browsers that support
service workers (shown as "Works offline" in the header). On iPad, keep using it in Bluefy: a Home Screen
icon added from Safari opens without Bluetooth.

**New workout** opens the builder: add Steady, Ramp, Intervals (repeats of on/off), Heart rate and Free ride steps,
with a live preview. Imported and built workouts can be edited later.

### Writing your own workout (.json)

```json
{
  "name": "My 4x8",
  "steps": [
    { "minutes": 10, "from": 45, "to": 75, "label": "Warm up" },
    { "repeat": 4, "steps": [
      { "minutes": 8, "power": 95 },
      { "minutes": 4, "power": 55, "label": "Recover" }
    ] },
    { "minutes": 5, "free": true, "label": "Free ride" },
    { "minutes": 5, "from": 60, "to": 40, "label": "Cool down" }
  ]
}
```

Power is % of FTP. `from`/`to` makes a ramp; `free: true` turns ERG off for that step.

Add `?demo` to the URL to see the screen with fake data, no Bluetooth needed.

## Development

No build step: it's plain HTML, CSS and JavaScript modules.

```sh
npm start   # serves on http://localhost:8080
npm install # once, for Garmin's FIT SDK used in tests
npm test    # unit tests (parsers, control commands, workouts, FIT export)
```

Before publishing a change, run `npm run bump` so browsers that cache hard (like Bluefy) load the new files. The version shows in the page header.
