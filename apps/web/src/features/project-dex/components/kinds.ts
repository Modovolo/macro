import { type TranslationKey, t } from '@app/lib/i18n';
import type { FileKind } from '../core/manifest';

/** A kind's name and its color from the theme's identity palette. */
export const KINDS: Record<FileKind, { label: TranslationKey; color: string }> =
  {
    cad: { label: 'projectDex.kindCad', color: 'var(--color-blue)' },
    mesh: { label: 'projectDex.kindMesh', color: 'var(--color-orange)' },
    board: { label: 'projectDex.kindBoard', color: 'var(--color-green)' },
    schematic: {
      label: 'projectDex.kindSchematic',
      color: 'var(--color-yellow)',
    },
    library: { label: 'projectDex.kindLibrary', color: 'var(--color-violet)' },
    eda: { label: 'projectDex.kindEda', color: 'var(--color-teal)' },
    fab: { label: 'projectDex.kindFab', color: 'var(--color-red)' },
    gcode: { label: 'projectDex.kindGcode', color: 'var(--color-pink)' },
    firmware: { label: 'projectDex.kindFirmware', color: 'var(--color-amber)' },
    doc: { label: 'projectDex.kindDoc', color: 'var(--color-ink-muted)' },
    image: { label: 'projectDex.kindImage', color: 'var(--color-purple)' },
    data: { label: 'projectDex.kindData', color: 'var(--color-ink-subtle)' },
    code: { label: 'projectDex.kindCode', color: 'var(--color-cyan)' },
    other: {
      label: 'projectDex.kindOther',
      color: 'var(--color-ink-disabled)',
    },
  };

const TYPES: Record<string, { label: TranslationKey; kind: FileKind }> = {
  CAD: { label: 'projectDex.typeCad', kind: 'cad' },
  Printable: { label: 'projectDex.typePrintable', kind: 'mesh' },
  PCB: { label: 'projectDex.typePcb', kind: 'board' },
  Schematic: { label: 'projectDex.typeSchematic', kind: 'schematic' },
  Fab: { label: 'projectDex.typeFab', kind: 'fab' },
  'G-code': { label: 'projectDex.typeGcode', kind: 'gcode' },
  Firmware: { label: 'projectDex.typeFirmware', kind: 'firmware' },
  BOM: { label: 'projectDex.typeBom', kind: 'data' },
  Scripts: { label: 'projectDex.typeScripts', kind: 'code' },
  Docs: { label: 'projectDex.typeDocs', kind: 'doc' },
};

/** An entry type's name and color; one not known here keeps its own name. */
export function typeDisplay(type: string): { label: string; color: string } {
  const known = TYPES[type];
  if (!known) return { label: type, color: KINDS.other.color };

  return { label: t(known.label), color: KINDS[known.kind].color };
}
