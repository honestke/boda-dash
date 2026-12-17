# Boda Dash

A 3D arcade courier game for the browser. Ride a motorbike taxi through a living city, weave through traffic, chain near misses and deliver parcels before the clock runs out. Spend what you earn on a faster bike.

Built with TypeScript, Three.js and Vite. Runs on desktop and on phones, with no downloads and no sound files: every sound is made live in the browser.

## Features

- **A new city every shift**: a downtown of glass towers fading out to low-rise streets, with zebra crossings, street lights, jacaranda trees, rooftop water tanks and neon.
- **Living streets**: saloons, pickups and painted matatus drive the grid on the left, stop for anything in their lane and turn at junctions. Pedestrians walk the pavements and jump clear of the bike.
- **Day and night**: a full day cycle with sunset skies, stars, lit windows, glowing neon and a working headlight.
- **Near-miss combos**: slip past cars at speed to build a combo for extra cash and nitro. Crash and the combo is gone.
- **Nitro**: a boost with speed lines, a wider camera and an exhaust flame.
- **Job types**: standard parcels, **express** jobs (double pay, less time) and **fragile** parcels (lose value with every crash, and break after three).
- **Garage**: upgrade engine, turbo, tyres and nitro tank with your earnings. Progress is saved in the browser.
- **Juice**: GPS minimap that turns with you, camera shake, sparks, dust, confetti, glow and screen flashes.
- **Live sound**: engine pitch follows your speed, plus nitro hiss, horn, crashes and delivery chimes.

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Accelerate | W or ↑ | ▲ |
| Brake / reverse | S, ↓ or Space | ■ |
| Steer | A D or ← → | ◀ ▶ |
| Nitro | Shift or N | N₂O |
| Horn | H | |
| Sound on/off | M | 🔊 |
| Pause | P or Esc | ❚❚ |

## Run it

```bash
npm install
npm run dev      # local dev server
npm test         # game rule tests
npm run build    # production build in dist/
```

Add `?clock=72` to the URL to start a shift at night.

## How the code is organised

- `src/logic.ts`: all game rules, with no rendering. City generation, bike physics, nitro, collisions, traffic, near misses, jobs, scoring, upgrades and time of day. Pure functions, fully tested.
- `src/scene.ts`: Three.js models: the city, sky and lighting, bike and rider, cars, and job markers.
- `src/effects.ts`: particles and pedestrians.
- `src/minimap.ts`: the rotating GPS map.
- `src/audio.ts`: Web Audio sound made in code.
- `src/main.ts`: renderer, glow effect, camera, input, HUD, screens, saving and the game loop.
- `tests/`: unit tests for the rules.

## Roadmap

- Police and rival couriers
- Rain and puddles
- Bike paint jobs and rider outfits
- More districts: market, highway, industrial area
- Online leaderboard and daily challenge city
