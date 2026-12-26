# Boda Dash: Nairobi

A 3D driving life sim set on the real roads of Nairobi and Kiambu. You arrive in the city with KSh 500, an old bicycle and a one-room mabati house in Mathare. Hustle for scarce delivery orders, pay rent, eat, and save for riding school. Get a boda on loan, then a car for a ride app, and finally a pickup and a matatu of your own.

Built with TypeScript, Three.js and Vite. It runs in the browser on desktop and phones, and is packaged as an Android app with Capacitor. Every sound is made live in code; there are no audio files.

![A boda on Kenyatta Avenue in the CBD](docs/cbd.jpg)

| Day one: a bicycle outside your mabati room in Mathare | Evening rush: waiting at a red light |
| --- | --- |
| ![Bicycle outside the home in Mathare](docs/mathare.jpg) | ![Boda at a traffic light in the evening](docs/evening.jpg) |

<p align="center"><img src="docs/region-map.jpg" width="300" alt="The phone map zoomed out to all of Nairobi and Kiambu, with petrol stations"><br><em>The phone map zoomed out to the whole region. Red dots are petrol stations.</em></p>

## How a career goes

1. **Bicycle** (KSh 500 in your pocket): pedal short deliveries, eat to keep your energy up, pay KSh 85 a night for your room.
2. **Class A licence** at the driving school (KSh 7,500), then your papers: smart DL card and helmet and reflector jacket.
3. **Boda on loan**: 10% deposit, daily repayments, fuel at real pump prices.
4. **Class B and a saloon** for ride-hailing, with a PSV badge and a certificate of good conduct.
5. **Pickup and matatu**: logistics loads and matatu routes, owned outright.

## Features

- **Real Nairobi and Kiambu**, from OpenStreetMap: a 58 × 55 km region with 11,600 road segments, from Kikuyu and Limuru to Kiambu, Ruiru and Thika, with Thika Road, Waiyaki Way, Mombasa Road, Kiambu Road and Limuru Road.
  - Every street and building in the CBD, including Moi Avenue, Kenyatta Avenue, Uhuru Highway and River Road. Buildings use their mapped heights and floor counts.
  - Every street in Mathare, with about 6,400 iron-sheet (mabati) houses.
  - Outside these two areas, the main roads only.
  - The city is drawn in tiles, so only the area around you is rendered. The phone map zooms from street level out to the whole region (🌍).
- **Traffic lights** at the busy junctions in town. Cars queue at red, and they never drive through you: they wait and hoot.
- **Home**: a mabati room in Mathare (KSh 85 a night) with a NYUMBANI sign. Sleep there and you wake with full energy; sleep anywhere else and you get only half.
- **Papers and gear** at real prices, bought in the Leseni app:
  - NTSA smart DL card (KSh 3,050), needed before you can own any motor vehicle.
  - Helmet and reflector jacket (KSh 3,500), needed for a boda.
  - Certificate of good conduct (KSh 1,050) and NTSA PSV badge (KSh 1,500), needed for ride-hail and matatu work.
- **A life story** in nine chapters, told by SMS from Mama, a boda rider friend, lenders and the driving school (the **Maisha** app): from 5 bicycle deliveries, to a class A licence, a boda on loan, a car, and finally a pickup and a matatu with no loans.
- **Five vehicles**, from a bicycle to logistics:
  - **Bicycle** deliveries: short hops, no fuel and no licence, but pedalling uses up your energy.
  - **Boda boda** deliveries: standard, express (bigger pay, less time) and fragile (loses value with each crash).
  - **Saloon** for ride-hailing: passengers only get in and out when you come to a stop, and they rate your driving.
  - **Matatu** routes: 4 to 6 stages, with passengers boarding and paying KSh 70 each.
  - **Pickup truck** logistics: carry loads of up to 1 tonne. Stop for 3 seconds to load and unload. Heavy loads make it slower.
- **Realistic money**, in Kenyan shillings:
  - You start with KSh 500 and a second-hand bicycle. A boda (KSh 135,000) needs a class A licence (KSh 7,500) and a 10% deposit, then about KSh 293 a day.
  - Rent for your room (KSh 85) and each vehicle's insurance, parking and SACCO fees are charged at midnight, together with loan repayments.
  - A missed repayment adds arrears and a late fee. After 3 missed days the lender takes back the financed vehicle, boda included.
- **Orders are hard to get**: they arrive by chance, mostly at the lunch (12–2) and evening (5–8) rush and hardly at all at night. New riders and riders with low ratings are sent fewer. Offers expire in under a minute, and another rider sometimes takes one before you do.
- **Energy**: pedalling tires you fast, and driving tires you slowly. Eat at a kibanda (the **Chakula** app: chai na mandazi, chapati na maharagwe, ugali na nyama). An exhausted rider can barely move. A night's sleep restores you.
  - Buy with cash or on a loan with a 10% deposit: saloon KSh 650,000, pickup KSh 1,450,000, matatu KSh 2,600,000.
  - Delivery, ride and cargo apps keep a commission (15%, 18% and 10%).
- **Driving licences**: class A (motorcycles) to start; class B for a car; then C1 for a pickup, or D1 for a matatu after 10 ride-hail trips. Each test is 5 checkpoints in a school vehicle, some of them full stops, with a 50 km/h limit. Collisions, speeding and rolling stops cost points; the pass mark is 70.
- **Fuel**: shown on the dashboard dial (E to F). Stop at one of 40 petrol stations and a pump panel appears: +5 L, +20 L or fill up. Each vehicle burns its real consumption (2.6 L/100 km for the boda up to 12 for the matatu), more at full throttle or on nitro, and a little when idling. Stations show pump prices (petrol KSh 177.30, diesel KSh 167.40). Run dry and you can call a rider with a jerrycan.
- **In-game phone** (Tab or 📱), with these apps:
  - **Haraka**: deliveries.
  - **Safiri**: rides.
  - **Stage**: matatu routes.
  - **Mizigo**: pickup loads.
  - **Maisha**: messages and the story so far.
  - **Chakula**: food and your energy.
  - **Mafuta**: fuel level, range and buying fuel at a station.
  - **Leseni**: the driving school and tests.
  - **Ramani**: a zoomable map of the city.
  - **Pesa**: your wallet, loans and transaction history.
  - **Motors**: buy vehicles (cash or loan) and upgrades.
  - **Settings**.

  Each job shows whether your current vehicle can take it, for example "Needs a car" or "Needs 3 seats".
- **First-person view** with a dashboard and steering wheel (V or 🎥), plus the chase camera.
- **Living streets**: traffic keeps left, follows one-way streets, stops for what is ahead and turns at junctions. Pedestrians walk the pavements.
- **Realistic graphics**: photo-scanned CC0 textures from Poly Haven for the roads, cabro pavements, red murram soil, dry grass, concrete roofs and rusty mabati verandas, and a photographed highveld sky that lights the scene and shows in car paint and glass. Other textures are made in code (paving slabs, painted kerbs, concrete, glass and four kinds of building facade with real window recesses), shopfronts with signboards and shutters, modelled cars with alloy wheels and clearcoat paint, matatu livery and Kenyan number plates, jointed riders and pedestrians, and three kinds of trees. Lighting comes from the sky, with soft shadows, ambient occlusion, AgX tone mapping and a colour grade, and a full day/night cycle with street lights, lit windows and headlights.
- **Near-miss combos and nitro** for extra cash.
- **Upgrades for each vehicle**: engine, turbo, tyres and nitro tank.
- **Saves** your career, vehicles and position.
- **Speedometer dial** with a nitro gauge and a fuel gauge built in.
- **Mobile ready**: in a phone browser it goes fullscreen and turns to landscape when you press Play; held upright, it asks you to turn the phone. The Android app turns between both landscape sides automatically. Also an on-screen steering wheel you turn by dragging, gas and brake pedals, safe-area support, landscape lock on Android, low graphics mode, and an FPS counter.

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

**[Download the Android app (APK)](https://github.com/honestke/boda-dash/releases/latest/download/boda-dash.apk)**: open the link on an Android 8 or newer phone, then open the downloaded file and allow the install.

The **Android app** workflow in GitHub Actions builds and signs the APK, then opens it on an emulator as a check.

The Android project is in `android/`. To build it you need [Android Studio](https://developer.android.com/studio), which includes Java and the Android SDK.

```bash
npm run android        # build the game and copy it into the Android project
npm run android:open   # open it in Android Studio
```

In Android Studio, use **Build › Generate Signed App Bundle** to make the `.aab` file that the Play Store needs. Keep the signing key safe: every future update must be signed with the same key.

Publishing on Google Play needs a Play Console developer account, a privacy policy URL, store screenshots and a content rating questionnaire.

## Textures and sky

Photo-scanned textures and the HDR sky come from [Poly Haven](https://polyhaven.com) and are CC0 (public domain): asphalt_02, interlocking_concrete_pavers, red_laterite_soil_stones, sparse_grass, dirty_concrete, rusty_corrugated_iron and kloofendal_48d_partly_cloudy_puresky. They are 1k maps, about 15 MB in all, in `public/assets`. The procedural textures show until the photos have loaded.

## Map data

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License. The credit is shown on the title screen and in the in-game map.

To rebuild the map, or to make a different area:

1. Download roads and buildings for a bounding box from the Overpass API into two JSON files.
2. Run:

   ```bash
   CLIP="-1.45,36.60,-0.95,37.12" ORIGIN="-1.290402,36.818272" INFORMAL="-1.272,36.845,-1.250,36.875" \
     node scripts/build-map.mjs roads.json buildings.json public/maps/nairobi-kiambu.json "Nairobi & Kiambu"
   ```

## How the code is organised

- `src/logic.ts`: vehicle physics, nitro, collision maths, upgrades and time of day.
- `src/world.ts`: the road graph built from the map, building collisions, kerbside spots and traffic AI.
- `src/career.ts`: vehicles and prices, licences and driving tests, loans and daily costs, fuel, job offers and the delivery, ride, route and cargo rules, ratings and the wallet.
- `src/scene.ts`: Three.js city, sky and lighting, petrol stations, player vehicles and cockpit, traffic cars and markers.
- `src/textures.ts`: surface textures made in code, each with colour, bump and roughness maps.
- `src/models.ts`: vehicle bodies, wheels, the motorbike and people.
- `src/phone.ts`: the in-game phone and its apps.
- `src/effects.ts`: particles and pedestrians.
- `src/minimap.ts`: the GPS minimap and the phone map.
- `src/audio.ts`: Web Audio sound made in code.
- `src/main.ts`: renderer, cameras, input, HUD, menus, saving and the game loop.
- `scripts/build-map.mjs`: turns OpenStreetMap data into the game's map format.
- `tests/`: unit tests, including checks against the real Nairobi map.

## Roadmap

- Detailed 3D models of matatus, cars, bodas and people (free Sketchfab models, credited)
- Every street in Westlands, Eastleigh, Kiambu town and Thika, not just the main roads
- Buses with longer routes and more stages
- Rain and traffic police
- Paint jobs and rider outfits

## Status

A playable prototype under active development. Saves may reset between versions.
