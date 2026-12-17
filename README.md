# Boda Dash: Nairobi

A 3D driving life sim set on the real streets of Nairobi's CBD. Start on a boda boda delivering parcels. Save up for a car and pick up passengers for a ride app. Then buy a matatu and run your own route, stopping at each stage to collect fares.

Built with TypeScript, Three.js and Vite. It runs in the browser on desktop and phones, and is packaged as an Android app with Capacitor. Every sound is made live in code; there are no audio files.

## Features

- **Real Nairobi**: about 1,250 road segments and 1,500 buildings from OpenStreetMap, including Moi Avenue, Kenyatta Avenue, Uhuru Highway, Haile Selassie Avenue, Tom Mboya Street and River Road. Buildings use their mapped heights and floor counts. The street you are on is shown on screen.
- **Three careers**:
  - **Boda boda** deliveries: standard, express (bigger pay, less time) and fragile (loses value with each crash).
  - **Saloon** for ride-hailing: passengers only get in and out when you come to a stop, and they rate your driving.
  - **Matatu** routes: 4 to 6 stages, with passengers boarding and paying the fare at each one.
- **In-game phone** (Tab or 📱), with these apps:
  - **Haraka**: deliveries.
  - **Safiri**: rides.
  - **Stage**: matatu routes.
  - **Ramani**: a zoomable map of the city.
  - **Pesa**: your wallet and transaction history.
  - **Motors**: buy vehicles and upgrades.
  - **Settings**.

  Each job shows whether your current vehicle can take it, for example "Needs a car" or "Needs 3 seats".
- **First-person view** with a dashboard and steering wheel (V or 🎥), plus the chase camera.
- **Living streets**: traffic keeps left, follows one-way streets, stops for what is ahead and turns at junctions. Pedestrians walk the pavements.
- **Realistic lighting**: an atmospheric sky with sun and clouds, reflective glass towers, shadows, fog, and a full day/night cycle with street lights, lit windows and headlights.
- **Near-miss combos and nitro** for extra cash.
- **Upgrades for each vehicle**: engine, turbo, tyres and nitro tank.
- **Saves** your career, vehicles and position.
- **Mobile ready**: touch controls, safe-area support, landscape lock on Android, low graphics mode, and an FPS counter.

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Accelerate | W or ↑ | ▲ |
| Brake / reverse | S, ↓ or Space | ■ |
| Steer | A D or ← → | ◀ ▶ |
| Nitro | Shift or N | N₂O |
| Phone | Tab or F | 📱 |
| Camera (first person) | V | 🎥 |
| Horn | H | 📯 |
| Sound on/off | M | Phone › Settings |
| Pause | P or Esc | ❚❚ |

## Run it

```bash
npm install
npm run dev      # local dev server
npm test         # tests for the rules, world and careers
npm run build    # production build in dist/
```

## Android app

The Android project is in `android/`. To build it you need [Android Studio](https://developer.android.com/studio), which includes Java and the Android SDK.

```bash
npm run android        # build the game and copy it into the Android project
npm run android:open   # open it in Android Studio
```

In Android Studio, use **Build › Generate Signed App Bundle** to make the `.aab` file that the Play Store needs. Keep the signing key safe: every future update must be signed with the same key.

Publishing on Google Play needs a Play Console developer account, a privacy policy URL, store screenshots and a content rating questionnaire.

## Map data

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License. The credit is shown on the title screen and in the in-game map.

To rebuild the map, or to make a different area:

1. Download roads and buildings for a bounding box from the Overpass API into two JSON files.
2. Run:

   ```bash
   node scripts/build-map.mjs roads.json buildings.json public/maps/nairobi-cbd.json "Nairobi CBD"
   ```

## How the code is organised

- `src/logic.ts`: vehicle physics, nitro, collision maths, upgrades and time of day.
- `src/world.ts`: the road graph built from the map, building collisions, kerbside spots and traffic AI.
- `src/career.ts`: vehicles, job offers, the delivery, ride and route rules, ratings and the wallet.
- `src/scene.ts`: Three.js city, sky and lighting, player vehicles and cockpit, traffic cars and markers.
- `src/phone.ts`: the in-game phone and its apps.
- `src/effects.ts`: particles and pedestrians.
- `src/minimap.ts`: the GPS minimap and the phone map.
- `src/audio.ts`: Web Audio sound made in code.
- `src/main.ts`: renderer, cameras, input, HUD, menus, saving and the game loop.
- `scripts/build-map.mjs`: turns OpenStreetMap data into the game's map format.
- `tests/`: unit tests, including checks against the real Nairobi map.

## Roadmap

- Buses with longer routes and more stages
- More of Nairobi: Westlands, Upper Hill, Eastleigh, Thika Road
- Rain, traffic police and fuel
- Paint jobs and rider outfits
