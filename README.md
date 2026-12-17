# Boda Dash

A 3D browser game. Ride a motorbike taxi through a city, collect parcels and deliver them before the clock runs out.

Built with TypeScript, Three.js and Vite. Runs in any modern browser, on desktop and on phones.

## Play

| Action | Keyboard | Touch |
| --- | --- | --- |
| Accelerate | W or ↑ | ▲ |
| Brake / reverse | S, ↓ or Space | ■ |
| Steer | A D or ← → | ◀ ▶ |

Ride to the **yellow ring** to collect a parcel, then to the **green ring** to deliver it. Every delivery earns points plus a bonus for spare seconds, and adds time for the next job. Jobs get tighter the more you deliver. Hitting a wall costs you most of your speed.

Every game builds a new city from a random seed.

## Run it

```bash
npm install
npm run dev      # local dev server
npm test         # game logic tests
npm run build    # production build in dist/
```

## How the code is organised

- `src/logic.ts`: the game rules, with no rendering. City generation, bike physics, collisions, jobs, timer and scoring. All pure functions, so they can be tested.
- `src/scene.ts`: Three.js models for the city, the bike and rider, and the pickup and drop-off markers.
- `src/main.ts`: renderer, camera, input, HUD and the game loop.
- `tests/logic.test.ts`: unit tests for the rules.

## Roadmap

- Sound effects and engine noise
- Traffic and pedestrians to avoid
- Fuel and repairs
- Day and night cycle
- Online leaderboard
