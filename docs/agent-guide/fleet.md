# Fleet and Project Dex

## Fleet (`/app/fleet`)

3D printers and print jobs from the print fleet the server names in
`FLEET_MCP_URL`. Each person connects it themselves: Settings → Integrations,
add an MCP server with the address the page shows, and sign in. Until then the
page shows the address and a button to Integrations.

- Open a job for its steps, geometry, the slicing plan and why each setting
  was chosen, the sliced result and its history (`/app/fleet/<job-id>`).
- **Send** queues the file on a printer. **Start** opens a dialog naming the
  printer; only its confirm button starts the machine. Never confirm it
  in a test against a real fleet.
- Lists refresh every 15 seconds and a moving job every 4.

New jobs come from agents: ask one that has the fleet connection to slice a
part. The page follows them.

## Project Dex (`/app/project-dex`)

A numbered index of what each hardware repository contains. Tabs choose the
project; search and type filters narrow the entries; an entry shows pictures
(or an emblem drawn from its file types), status, stats and its folder tree.

The self-host proxy serves the data at `/project-dex-data/`. A local stack has
no such route, so the page shows "The project index could not be loaded."
