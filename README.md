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
- [ ] Step 3: workout player
- [ ] Step 4: save rides and export .fit/.tcx

## Using it

1. Wake the trainer by pedaling, and wear the HR strap (it needs skin contact to show up).
2. Close the Wahoo or Zwift apps on other devices: a trainer accepts only a limited number of Bluetooth connections.
3. Tap **Connect** next to Trainer, pick the KICKR, then do the same for Heart rate.

4. In the ERG box, tap **Turn on**. The trainer holds the target watts no matter your cadence or gear.
   Use −25/−5/+5/+25 or type a number. **Turn off** switches to a flat-road free ride.

Add `?demo` to the URL to see the screen with fake data, no Bluetooth needed.

## Development

No build step: it's plain HTML, CSS and JavaScript modules.

```sh
npm start   # serves on http://localhost:8080
npm test    # unit tests for the Bluetooth data parsers
```
