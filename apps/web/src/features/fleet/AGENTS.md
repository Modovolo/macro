# Fleet

3D printers and print jobs at `/app/fleet`; one job at `/app/fleet/<job-id>`.
Data comes from the cognition service's `/fleet` routes (`crates/print_fleet`),
which reach the fleet through the person's own MCP connection.

- `fleet.tsx`: route, queries, the not-connected states, actions.
- `core/print-steps.ts`: a job's stage as steps, and what may be done in it.
- `views/`: the overview, one job, and its send/start/cancel buttons.

Sending queues a file on a printer and moves nothing. Starting heats and moves
a real machine: it always asks first, names the printer, and is dropped if the
job moved to another printer while the question was open. Keep it that way.

Stage names and refusal reasons are the fleet's; show a refusal as it came.

Checks: web check, `core/print-steps.test.ts`, `cargo test -p print_fleet`.
