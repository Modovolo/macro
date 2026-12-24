# Orchestration workspace

Open **Large Marg** in the sidebar or visit `/orchestrator`. Use the **LM**
tab for a resizable dock, or switch between Chat and Plan on narrow screens.
The page and dock share a conversation. **New** starts another conversation.
Use the conversation selector to return to earlier work.

## Plan and delegate

1. Select connected app names under **Context** and add only the details you
   want to share. This informs the planner. The selected agent's permissions
   determine which tools it can use. No app records are fetched automatically.
2. Describe the goal. The planning request includes the last six messages
   (up to 2,000 characters each), eligible agent names, recent task titles
   and statuses, chosen app names, added context and your new message.
   The configured Core provider receives this information. Never paste keys.
3. Inspect each proposed task and its dependencies. Select a managed agent
   with automatic permission approval turned off. Check its instructions
   and edit the prompt before **Approve and start**. The agent receives
   only that prompt and runs under its existing model and tool configuration.
4. While visible, the board checks the six most recent unaccepted sessions
   every six seconds. It stops on completion and backs off on errors. Use
   **Refresh session** for older sessions. Review tool arguments and approve once or deny. Other
   permission types, follow-up prompts and cancellation remain in Agents.
   If a launch is unconfirmed, check the session link before starting new work.
5. Inspect the answer and **Accept result** to release dependent tasks for
   review. Copy a response into chat context before asking for synthesis,
   or edit a downstream prompt to include verified facts. No result is
   automatically sent to another agent.

## Scope and retention

The browser stores conversation text, task prompts, choices, dependencies,
acceptance and session IDs under the signed-in account in local storage.
This is device-local storage, readable by anyone with access to the browser
profile. Deleting a conversation removes its local record. Agent sessions,
their logs and Core telemetry retain their own lifecycles. Closing the dock
or deleting a conversation does not stop work. Avoid editing from two tabs.

The web client bundles a snapshot of the shared chat SDK (0.3.0) in
`apps/web/vendor/large-marg`. Refresh the seven JavaScript modules from
the SDK package together and verify the narrow TypeScript interface when
upgrading. The application owns the authenticated transport.

[Deployment and rollback](../../selfhost/k8s/README.md#orchestration-workspace)
