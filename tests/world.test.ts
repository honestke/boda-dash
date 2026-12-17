import { describe, expect, it } from 'vitest';
import { BIKE, distance, makeRng } from '../src/logic';
import {
  CAR,
  type Car,
  buildWorld,
  collideCars,
  collideWorld,
  laneFor,
  nearMisses,
  nearestEdge,
  onRoad,
  pointAt,
  pointInPolygon,
  pushOutPolygon,
  recycleTraffic,
  spawnTraffic,
  startPose,
  stepTraffic,
} from '../src/world';
import { gridMap, nairobiMap } from './helpers';

const grid = buildWorld(gridMap());

describe('geometry', () => {
  const square = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 10 }, { x: 0, z: 10 }];
  const ell = [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 4 }, { x: 4, z: 4 }, { x: 4, z: 10 }, { x: 0, z: 10 }];

  it('knows inside from outside, including odd shapes', () => {
    expect(pointInPolygon({ x: 5, z: 5 }, square)).toBe(true);
    expect(pointInPolygon({ x: 11, z: 5 }, square)).toBe(false);
    expect(pointInPolygon({ x: 2, z: 8 }, ell)).toBe(true);
    expect(pointInPolygon({ x: 8, z: 8 }, ell)).toBe(false); // the notch
  });

  it('pushes a circle out of a wall it overlaps', () => {
    const out = pushOutPolygon({ x: 10.5, z: 5 }, 1, square)!;
    expect(out.x).toBeCloseTo(11, 6);
    expect(pushOutPolygon({ x: 12, z: 5 }, 1, square)).toBeNull();
  });

  it('pushes a circle that is inside out the nearest wall', () => {
    const out = pushOutPolygon({ x: 9.5, z: 5 }, 1, square)!;
    expect(out.x).toBeCloseTo(11, 6);
    const notch = pushOutPolygon({ x: 3.5, z: 8 }, 1, ell)!; // just inside the L's inner wall
    expect(notch.x).toBeCloseTo(5, 6);
    expect(notch.z).toBeCloseTo(8, 6);
  });
});

describe('world', () => {
  it('builds a road graph with lengths and junction links', () => {
    expect(grid.edges.length).toBe(40);
    expect(grid.edges[0].length).toBeCloseTo(100, 6);
    expect(grid.nodeEdges[0].length).toBe(2); // a corner
    expect(grid.nodeEdges[6].length).toBe(4); // a crossroads
  });

  it('finds points along a road, shifted into the left lane', () => {
    const e = grid.edges[0]; // runs +z from (0,0)
    const p = pointAt(e, 50, 2);
    expect(p.z).toBeCloseTo(50, 6);
    expect(p.x).toBeCloseTo(2, 6); // left of travel along +z is +x
    expect(p.heading).toBeCloseTo(0, 6);
    expect(laneFor(e, 0)).toBeGreaterThan(0);
  });

  it('places job spots on the road, never inside buildings', () => {
    expect(grid.spots.length).toBeGreaterThan(20);
    for (const s of grid.spots) {
      expect(onRoad(grid, s)).toBe(true);
      for (const b of grid.buildings) expect(pointInPolygon(s, b.pts)).toBe(false);
    }
  });

  it('stops a vehicle at a building wall and slows it', () => {
    const res = collideWorld({ x: 50, z: 50, heading: 0, speed: 20 }, grid);
    expect(res.crashed).toBe(true);
    expect(res.bike.speed).toBeCloseTo(20 * BIKE.crashKeep, 6);
    for (const b of grid.buildings) expect(pointInPolygon(res.bike, b.pts)).toBe(false);
  });

  it('leaves a vehicle on open road alone and keeps it inside the map', () => {
    expect(collideWorld({ x: 0, z: 50, heading: 0, speed: 5 }, grid).crashed).toBe(false);
    const res = collideWorld({ x: -500, z: 50, heading: 0, speed: 5 }, grid);
    expect(res.crashed).toBe(true);
    expect(res.bike.x).toBe(grid.bounds.minX);
  });

  it('names the street under the player', () => {
    const n = nearestEdge(grid, { x: 1, z: 50 })!;
    expect(n.edge.name).toBe('Street 0');
    expect(n.dist).toBeCloseTo(1, 6);
  });

  it('picks a start on a long road, facing along it', () => {
    const s = startPose(grid);
    expect(onRoad(grid, s)).toBe(true);
    expect(collideWorld(s, grid).crashed).toBe(false);
  });
});

describe('traffic', () => {
  it('spawns cars on roads near the player, not on top of them', () => {
    const near = { x: 200, z: 200 };
    const cars = spawnTraffic(makeRng(1), grid, 20, near, 400, 30);
    expect(cars.length).toBeGreaterThan(10);
    for (const c of cars) {
      expect(onRoad(grid, c)).toBe(true);
      expect(distance(c, near)).toBeGreaterThanOrEqual(30);
    }
  });

  it('keeps cars driving on roads over a long run', () => {
    const rng = makeRng(2);
    const cars = spawnTraffic(rng, grid, 15, { x: 200, z: 200 });
    const start = cars.map((c) => ({ x: c.x, z: c.z }));
    for (let i = 0; i < 60 * 40; i++) stepTraffic(cars, grid, { x: -999, z: -999 }, 1, rng, 1 / 60);
    expect(cars.filter((c, i) => distance(c, start[i]) > 5).length).toBeGreaterThan(cars.length * 0.7);
    for (const c of cars) expect(onRoad(grid, c)).toBe(true);
  });

  it('stops for the player in its lane', () => {
    const rng = makeRng(3);
    const [car] = spawnTraffic(rng, grid, 1, { x: 200, z: 200 });
    const ahead = { x: car.x + Math.sin(car.heading) * 6, z: car.z + Math.cos(car.heading) * 6 };
    for (let i = 0; i < 90; i++) stepTraffic([car], grid, ahead, 1, rng, 1 / 60);
    expect(car.speed).toBe(0);
  });

  it('moves far-away cars back near the player', () => {
    const rng = makeRng(4);
    const cars = spawnTraffic(rng, grid, 10, { x: 0, z: 0 }, 150, 10);
    const player = { x: 400, z: 400 };
    recycleTraffic(cars, grid, player, rng, 300);
    for (const c of cars) expect(distance(c, player)).toBeLessThan(300);
  });

  it('knocks the player back on contact, and counts close passes once', () => {
    const car: Car = { id: 0, edge: 0, dir: 1, s: 0, speed: 10, cruise: 10, lane: 0, x: 0, z: 0, heading: 0, stuck: 0, cooldown: 0, kind: 0 };
    const hit = collideCars({ x: 0.5, z: 2.5, heading: Math.PI, speed: 20 }, [car]);
    expect(hit.crashed).toBe(true);
    expect(hit.bike.speed).toBeCloseTo(20 * BIKE.crashKeep, 6);

    const other = { ...car, cooldown: 0 };
    const pass = { x: CAR.width / 2 + BIKE.radius + 0.6, z: 0, heading: 0, speed: 20 };
    expect(nearMisses(pass, [other])).toBe(1);
    expect(nearMisses(pass, [other])).toBe(0);
    expect(nearMisses({ ...pass, speed: 5 }, [{ ...car }])).toBe(0);
  });
});

describe('Nairobi map', () => {
  const nairobi = buildWorld(nairobiMap());

  it('has the real CBD streets and buildings', () => {
    const names = new Set(nairobi.edges.map((e) => e.name));
    for (const street of ['Moi Avenue', 'Kenyatta Avenue', 'Uhuru Highway', 'Tom Mboya Street', 'Haile Selassie Avenue']) {
      expect(names.has(street)).toBe(true);
    }
    expect(nairobi.buildings.length).toBeGreaterThan(1000);
    expect(nairobi.attribution).toContain('OpenStreetMap');
  });

  it('has plenty of job spots on roads', () => {
    expect(nairobi.spots.length).toBeGreaterThan(200);
    for (const s of nairobi.spots.slice(0, 100)) expect(onRoad(nairobi, s)).toBe(true);
  });

  it('starts the player on a clear road', () => {
    const s = startPose(nairobi);
    expect(onRoad(nairobi, s)).toBe(true);
    expect(collideWorld(s, nairobi).crashed).toBe(false);
  });

  it('runs traffic for a minute without cars leaving the roads', () => {
    const rng = makeRng(9);
    const start = startPose(nairobi);
    const cars = spawnTraffic(rng, nairobi, 40, start);
    for (let i = 0; i < 60 * 60; i++) stepTraffic(cars, nairobi, start, 1, rng, 1 / 60);
    const off = cars.filter((c) => !onRoad(nairobi, c)).length;
    expect(off).toBeLessThanOrEqual(2); // lanes can sit just past the kerb at sharp junctions
  });
});
