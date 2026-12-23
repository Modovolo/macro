import type { DexEntry, FileKind } from './manifest';

export function entryNumber(num: number): string {
  return String(num).padStart(3, '0');
}

/** Entries of every chosen type whose name, number, path or text has the words. */
export function filterEntries(
  entries: readonly DexEntry[],
  search: string,
  types: readonly string[]
): DexEntry[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);

  return entries.filter((entry) => {
    if (!types.every((type) => entry.types.includes(type))) return false;

    const text = [
      entry.name,
      entry.path,
      entryNumber(entry.num),
      entry.description ?? '',
      ...entry.types,
    ]
      .join(' ')
      .toLowerCase();

    return words.every((word) => text.includes(word));
  });
}

/** Every type in the project with how many entries have it, most common first. */
export function countTypes(
  entries: readonly DexEntry[]
): { type: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const type of entries.flatMap((entry) => entry.types))
    counts.set(type, (counts.get(type) ?? 0) + 1);

  return [...counts]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count);
}

/** The entries before and after one, going round at the ends. */
export function neighbours(entries: readonly DexEntry[], id: string) {
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0 || entries.length < 2) return undefined;

  return {
    previous: entries[(index - 1 + entries.length) % entries.length],
    next: entries[(index + 1) % entries.length],
  };
}

/**
 * Each stat of an entry as a percentage of the project's highest. Sizes span
 * from bytes to hundreds of megabytes, so they compare on a log scale and
 * counts on a square root, which keeps small entries visible.
 */
export function statBars(entries: readonly DexEntry[], entry: DexEntry) {
  return entry.stats.map((stat) => {
    const highest = Math.max(
      1,
      ...entries.flatMap((other) =>
        other.stats
          .filter((candidate) => candidate.key === stat.key)
          .map((candidate) => candidate.value)
      )
    );
    const ratio =
      stat.unit === 'bytes'
        ? Math.log(stat.value + 1) / Math.log(highest + 1)
        : Math.sqrt(stat.value / highest);
    const least = stat.value > 0 ? 3 : 0;

    return { ...stat, percent: Math.max(Math.round(ratio * 100), least) };
  });
}

/** FNV-1a: the same text always gives the same number. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (const character of text) {
    value ^= character.charCodeAt(0);
    value = Math.imul(value, 0x01000193);
  }

  return value >>> 0;
}

/** A small seeded generator (mulberry32) of numbers from 0 up to 1. */
function seededRandom(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Tiles along one side of an emblem. */
export const EMBLEM_SIZE = 7;

export type EmblemTile = {
  row: number;
  column: number;
  kind: FileKind;
  opacity: number;
};

/**
 * A mirrored tile pattern for an entry without a picture, in the colors of its
 * commonest file kinds. It depends only on the entry, so it never changes.
 */
export function emblemTiles(entry: Pick<DexEntry, 'id' | 'mix'>): EmblemTile[] {
  const random = seededRandom(hash(entry.id));
  const kinds = entry.mix.slice(0, 3).map((part) => part.cat);
  const middle = Math.floor(EMBLEM_SIZE / 2);
  const tiles: EmblemTile[] = [];

  for (let row = 0; row < EMBLEM_SIZE; row++) {
    for (let column = 0; column <= middle; column++) {
      const filled = random() < (column === middle ? 0.68 : 0.5);
      const kind = kinds[Math.floor(random() * kinds.length)] ?? 'other';
      const opacity = 0.55 + random() * 0.45;
      if (!filled) continue;

      tiles.push({ row, column, kind, opacity });
      if (column !== middle)
        tiles.push({ row, column: EMBLEM_SIZE - 1 - column, kind, opacity });
    }
  }

  return tiles;
}
