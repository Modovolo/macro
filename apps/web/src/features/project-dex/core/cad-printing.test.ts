import { expect, it } from 'vitest';
import { listPartFiles, parseFleetJobId } from './cad-printing';

it('lists nested STL candidates separately from source CAD and other meshes', () => {
  expect(
    listPartFiles({
      n: 'bracket',
      d: [
        { n: 'bracket.step', c: 'cad' },
        {
          n: 'exports',
          d: [
            { n: 'body.STL', c: 'mesh' },
            { n: 'assembly.3mf', c: 'mesh' },
            { n: 'notes.stl', c: 'doc' },
          ],
        },
      ],
    })
  ).toEqual({ cad: ['bracket.step'], stl: ['exports/body.STL'] });
});

it('accepts a pasted Fleet ID but rejects paths and oversized IDs', () => {
  expect(parseFleetJobId(' 0123abc\n')).toBe('0123abc');
  expect(parseFleetJobId('')).toBeUndefined();
  expect(parseFleetJobId('../0123abc')).toBeUndefined();
  expect(parseFleetJobId('a'.repeat(65))).toBeUndefined();
});
