import { expect, it } from 'vitest';
import {
  countTypes,
  EMBLEM_SIZE,
  emblemTiles,
  filterEntries,
  neighbours,
  statBars,
} from './entries';
import { type DexEntry, projectManifest } from './manifest';

const entry = (over: Partial<DexEntry>): DexEntry => ({
  id: 'bracket',
  num: 1,
  name: 'Bracket',
  path: 'parts/bracket',
  files: 1,
  bytes: 10,
  types: ['CAD'],
  mix: [{ cat: 'cad', count: 1, bytes: 10 }],
  stats: [],
  facts: [],
  images: [],
  tree: { n: 'parts/bracket', d: [] },
  ...over,
});

const bracket = entry({
  description: 'Holds the sensor',
  types: ['CAD', 'Docs'],
});
const board = entry({ id: 'board', num: 12, name: 'Board', types: ['PCB'] });
const jig = entry({ id: 'jig', num: 3, name: 'Jig', types: ['CAD'] });
const entries = [bracket, board, jig];
const ids = (found: readonly DexEntry[]) => found.map((item) => item.id);

it('finds entries by every word, in any field, within every chosen type', () => {
  expect(ids(filterEntries(entries, 'sensor BRACKET', []))).toEqual([
    'bracket',
  ]);
  expect(ids(filterEntries(entries, '012', []))).toEqual(['board']);
  expect(ids(filterEntries(entries, '', ['CAD', 'Docs']))).toEqual(['bracket']);
  expect(filterEntries(entries, 'sensor', ['PCB'])).toEqual([]);
});

it('counts types with the commonest first', () => {
  expect(countTypes(entries)[0]).toEqual({ type: 'CAD', count: 2 });
});

it('goes round at both ends and has no neighbours for an unknown entry', () => {
  expect(neighbours(entries, 'bracket')?.previous?.id).toBe('jig');
  expect(neighbours(entries, 'jig')?.next?.id).toBe('bracket');
  expect(neighbours(entries, 'missing')).toBeUndefined();
});

it('measures bars against the highest entry and keeps a small value visible', () => {
  const stat = (value: number) => [{ key: 'files', label: 'Files', value }];
  const small = entry({ stats: stat(1) });
  const large = entry({ id: 'large', stats: stat(10_000) });
  const none = entry({ id: 'none', stats: stat(0) });
  const project = [small, large, none];

  expect(statBars(project, large)[0]?.percent).toBe(100);
  expect(statBars(project, small)[0]?.percent).toBe(3);
  expect(statBars(project, none)[0]?.percent).toBe(0);
});

it('draws the same mirrored emblem for an entry every time', () => {
  const tiles = emblemTiles(bracket);
  const places = new Set(tiles.map((tile) => `${tile.row}:${tile.column}`));

  expect(emblemTiles(bracket)).toEqual(tiles);
  expect(emblemTiles(board)).not.toEqual(tiles);
  for (const { row, column } of tiles)
    expect(places.has(`${row}:${EMBLEM_SIZE - 1 - column}`)).toBe(true);
});

it('reads a manifest with a file kind it does not know, and refuses a project id that is a path', () => {
  const manifest = {
    id: 'shop',
    title: 'Shop',
    tagline: 'Parts',
    source: { name: 'shop', commit: 'abc1234' },
    generatedAt: '2026-01-02T03:04:05Z',
    totals: { entries: 1, files: 1, bytes: 10 },
    entries: [
      {
        ...entry({}),
        images: undefined,
        mix: [{ cat: 'hologram', count: 1, bytes: 10 }],
      },
    ],
  };

  const read = projectManifest.parse(manifest);
  expect(read.entries[0]?.mix[0]?.cat).toBe('other');
  expect(read.entries[0]?.images).toEqual([]);
  expect(
    projectManifest.safeParse({ ...manifest, id: '../shop' }).success
  ).toBe(false);
});
