# print_fleet

## What it is

A person's 3D printers and print jobs, for the web's Fleet page. The fleet is
an MCP server the person connects by URL; this crate finds that connection and
calls a fixed list of its tools.

## Start here

- `src/domain/models.rs`: what the web gets. `src/domain/ports.rs`: `Fleet`.
- `src/outbound/mcp.rs`: the tools it may call and how their answers are read.
- `src/inbound/axum_router.rs`: `/fleet`, mounted by the cognition service.

## Rules

- `FLEET_MCP_URL` names the one server it uses. Unset, the page says so.
- Never add a route that calls a tool by a name from the request.
- Send, start and cancel are for people only: programs get 403, because start
  moves a real machine.
- A refusal by the fleet is a 409 with its reason. Other failures hide details.

Test with `cargo test -p print_fleet`.
