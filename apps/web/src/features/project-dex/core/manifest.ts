import { z } from 'zod';

/** File kinds the generator sorts files into. A kind added later reads as `other`. */
export const FILE_KINDS = [
  'cad',
  'mesh',
  'board',
  'schematic',
  'library',
  'eda',
  'fab',
  'gcode',
  'firmware',
  'doc',
  'image',
  'data',
  'code',
  'other',
] as const;
export type FileKind = (typeof FILE_KINDS)[number];

const fileKind = z.enum(FILE_KINDS).catch('other');

/** A project's id is also the name of its file, so nothing else may be in it. */
const projectId = z.string().regex(/^[\w-]+$/);

const image = z.object({
  name: z.string(),
  src: z.string(),
  thumb: z.string().optional(),
  w: z.number(),
  h: z.number(),
});

/** A folder (`d`) or a file: name, size, kind, and how many files are inside. */
export type TreeNode = {
  n: string;
  s?: number;
  c?: FileKind;
  f?: number;
  d?: TreeNode[];
};

const treeNode: z.ZodType<TreeNode> = z.lazy(() =>
  z.object({
    n: z.string(),
    s: z.number().optional(),
    c: fileKind.optional(),
    f: z.number().optional(),
    d: z.array(treeNode).optional(),
  })
);

const entry = z.object({
  id: z.string(),
  num: z.number(),
  name: z.string(),
  path: z.string(),
  files: z.number(),
  bytes: z.number(),
  types: z.array(z.string()),
  mix: z.array(
    z.object({ cat: fileKind, count: z.number(), bytes: z.number() })
  ),
  description: z.string().optional(),
  descriptionSource: z.string().optional(),
  status: z
    .array(
      z.object({
        item: z.string(),
        state: z.string(),
        next: z.string().optional(),
      })
    )
    .optional(),
  statusSource: z.string().optional(),
  lastCommit: z.string().optional(),
  stats: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      value: z.number(),
      unit: z.string().optional(),
    })
  ),
  facts: z.array(z.object({ label: z.string(), value: z.string() })),
  images: z.array(image).default([]),
  tree: treeNode,
});

/** One project: every entry in its repository. */
export const projectManifest = z.object({
  id: projectId,
  title: z.string(),
  tagline: z.string(),
  source: z.object({
    name: z.string(),
    commit: z.string(),
  }),
  generatedAt: z.string(),
  totals: z.object({
    entries: z.number(),
    files: z.number(),
    bytes: z.number(),
  }),
  entries: z.array(entry),
});

/** The projects there are. */
export const projectIndex = z.array(
  z.object({ id: projectId, title: z.string() })
);

export type ProjectManifest = z.infer<typeof projectManifest>;
export type ProjectSummary = z.infer<typeof projectIndex>[number];
export type DexEntry = z.infer<typeof entry>;
