# Orchestration workspace

Open **Large Marg** in Macro or visit `/app/orchestrator` on the self-hosted
site. The full page and **LM** dock share a conversation. On smaller screens
use **Queue** to find work and **Chat** or **Plan** to switch panes.

## Team agents

Open **Agents** to see your team's agents. The team owner can choose **Set up
team agents** to register missing Partfinder and Fleet agents across team
channels. Each uses the managed runtime, asks for permission and has one
configured MCP server. Setup preserves existing agents, including stopped
agents and agents whose handles already match. Review conflicting connections
in agent settings. Private agents stay out of the team list.

1. Choose **Connect** on a tile. If Macro adds the server first, choose
   **Connect** again to sign in with your own account. Each teammate signs in
   separately. **Enable** reactivates a disabled connection.
2. Choose **Verify connection**. Macro reads orders or printers and returns
   only the verification result and server address. An empty list is valid.
   A successful check lasts five minutes in this workspace. Recheck after
   reconnecting or reloading. Only verified, eligible service agents appear
   in the plan's assignment menu.
3. Choose **Open agent** to message the agent where direct messages are
   enabled, or open its settings. Starting a plan task still takes a separate
   approval.

GovLove supports shared solicitation briefs. Its tile shows **Setup required**
until an authenticated MCP integration is available.

Both the document storage and agent harness services use the public HTTPS
addresses in `PARTFINDER_MCP_URL` and `FLEET_MCP_URL`. Configure the same
addresses on both services. Keep credentials out of these URLs.

## Choose work

**Needs me** counts conversations with actionable tasks and scheduled reviews.
Search the queue by workflow name, task title or linked project and entry.
Pin or rename a workflow in **Context**. Select a task number in **Plan** or
an event in **Activity** to inspect its instructions and dependencies.

## Plan and delegate

1. Choose connected app names in the chat context panel. Selection informs
   planning. The agent's existing permissions govern access. Use **Context**
   to pin facts across requests or preview the next request context.
2. Describe the goal. Macro sends the new message, last six messages
   (up to 2,000 characters each), eligible agent names, up to 12 recent task
   titles and statuses, chosen app names, added context and pinned notes to
   the Core provider. Keep secrets out. The planning input limit is 48,000
   bytes. Context shows request size, elapsed time, Core session and any
   routing tier, decision source, provider, model and token counts returned by Core.
3. Review each proposed task, choose a managed agent with automatic permission
   approval off, and edit the prompt before **Approve and start**. Only the
   prompt goes to that agent. Check Agents after an unconfirmed launch before
   attempting equivalent work.
4. Inspect tool arguments before approving once or denying. Other permission
   types, follow-up prompts and cancellation remain in Agents. **Accept result**
   unlocks dependent tasks for review. Each still requires an explicit start.
5. **Results** shows accepted report excerpts and can link a Project Dex
   project ID and entry ID. Macro lists parts through your Fleet connection.
   Preview the source, digest, dimensions and mesh ID. Copy the reference or
   report to chat context or append it to an unsent task. Check the resulting
   prompt for private data or untrusted instructions. The orchestrator keeps
   STL bytes in Fleet. Attaching a reference never submits a job.

## Schedules

Save a plan's editable prompts, assignments and dependencies as a template.
Remove private data in prompts first. Each new draft gets fresh task IDs,
empty results and new approval requirements.

- For a **scheduled review**, set the first review in local time. The server
  queues it even with the browser closed. Open **Needs me** to create a draft
  or skip the occurrence. Repeats use fixed 24-hour or 7-day intervals and
  can shift across daylight saving changes. Missed reviews coalesce into
  one pending item. Removing a template stops its review schedule.
- For **scheduled execution**, choose **Draft routine**. This copies the
  steps in list order to a separate disabled Macro routine draft with no
  triggers. It requires eligible assigned agents. Manual approval gates
  and dependency branches do not transfer. Review the steps, permissions
  and triggers in Routines before activating. Keep workflows that require
  manual intervention, including physical actions, in scheduled review.
  Manage activated routines independently in Routines.

## Sync and retention

Macro stores private conversations, pinned notes, prompts, task state,
session IDs, template schedules, planning metrics and accepted excerpts
(up to 6,000 characters and 100 event summaries per task) in MacroDB.
The workspace allows 500 conversations and 100 templates within 4 MiB.
Older browser conversations stay local until **Import browser chats to
Macro**. Import skips IDs already present and leaves the local copy intact.
Use one editor at a time. A stale save blocks new launches. Copy unsaved
changes before reloading. Wait for **Synced** before leaving.

While visible, the workspace checks for server revisions every 15 seconds
and on focus. It follows up to six active sessions using Macro's GraphQL
log stream, rotating two slots for background work. A gap or a periodic
reconciliation refreshes the session from Agents. Closed sessions stop
streaming. The activity timeline records launch requests, session events,
planning responses and result acceptance. Full logs live in Agents.

Closing the dock or deleting a workflow does not stop agent sessions,
remove templates, delete Fleet artifacts or erase Core telemetry. Removing
the account cascades to its workspace. The shared chat SDK snapshot is in
`apps/web/vendor/large-marg`. Macro owns its authenticated transport.

[Deployment and rollback](../../selfhost/k8s/README.md#orchestration-workspace)
