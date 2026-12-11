# Discord Archive

Standalone authenticated page at `/app/discord-archive`, with a legacy shortcut
in Customers. This feature creates Markdown documents, not native channels.

- `discord-archive.tsx`: route/auth wiring and Customers shortcut.
- `export-panel.tsx`: saved private connection, batch progress, and per-batch preview.
- `export-fetch.ts`: Macro bearer auth for the selfhost service.
- `generated/api.ts`: generated from `selfhost/discord_export/openapi.json`.
- `archive-view.tsx`: local export preview, document save and agent drafts.
- `core/archive.ts`: validation, UTC month grouping, source links, literal
  Markdown fences and request size checks. Keep it independent of app services.

Never persist raw exports in browser storage or telemetry. Agent actions open
unsent drafts; importing doesn't mutate CRM records.

Checks: web check, core archive tests, CRM architecture tests, and the Discord
workflow in `crm/browser-test/member-access` (desktop and phone). That fixture
replaces document creation and agent handoff, not parsing or UI.
