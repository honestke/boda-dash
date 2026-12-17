import { readFileSync } from 'node:fs';
import type { MapData } from '../src/world';

/** A small square grid town in the map file format, for predictable tests. */
export function gridMap(n = 4, cell = 100, width = 10): MapData {
  const nodes: [number, number][] = [];
  const id = (i: number, j: number) => i * (n + 1) + j;
  for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) nodes.push([i * cell, j * cell]);
  const edges: MapData['edges'] = [];
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j < n; j++) {
      edges.push({ a: id(i, j), b: id(i, j + 1), w: width, k: 'primary', n: `Street ${i}`, c: 1, p: [nodes[id(i, j)], nodes[id(i, j + 1)]] });
      edges.push({ a: id(j, i), b: id(j + 1, i), w: width, k: 'secondary', n: `Avenue ${i}`, c: 1, p: [nodes[id(j, i)], nodes[id(j + 1, i)]] });
    }
  }
  const buildings: MapData['buildings'] = [];
  const m = width / 2 + 4;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const x0 = i * cell + m;
      const z0 = j * cell + m;
      const x1 = (i + 1) * cell - m;
      const z1 = (j + 1) * cell - m;
      buildings.push({ h: 20, p: [[x0, z0], [x1, z0], [x1, z1], [x0, z1]] });
    }
  }
  return {
    name: 'Grid',
    attribution: 'test',
    origin: [0, 0],
    bounds: [-width, -width, n * cell + width, n * cell + width],
    nodes,
    edges,
    buildings,
    parks: [],
  };
}

export function nairobiMap(): MapData {
  return JSON.parse(readFileSync(new URL('../public/maps/nairobi-cbd.json', import.meta.url), 'utf8')) as MapData;
}
