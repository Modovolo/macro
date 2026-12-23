# Project Dex

Numbered index of what each hardware repository contains, at
`/app/project-dex/<project>/<entry>`.

**This repository is public and the projects are not.** Never commit project
names, manifests, descriptions or pictures here, including in tests and docs.
The page reads everything at runtime from `/project-dex-data/` on its own
origin, which the self-host proxy serves behind its login
(`selfhost/k8s/render.py`). Without that proxy the page shows its load error.

- `project-dex.tsx`: route, queries, project tabs.
- `core/manifest.ts`: the schema of what the generator writes. Unknown file
  kinds read as `other`.
- `core/entries.ts`: search, type counts, stat scales and the emblem drawn for
  an entry without pictures. Pure and deterministic.
- `views/`: the entry grid and one entry.

Checks: web check and `core/entries.test.ts`.
