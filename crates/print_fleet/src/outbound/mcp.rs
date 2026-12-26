//! The fleet through the person's own connection to its MCP server.

use super::reviewer::Reviewer;
use crate::domain::models::{
    FleetOverview, GeneratedPartFile, GeneratedParts, JobId, PrintJob, PrintJobSummary, Printer,
};
use crate::domain::ports::{FleetError, PrintFleet};
use ai_toolset::{RequestContext, ToolSet as _};
use connectors_core::models::{ConnectorKey, ServerUrl, Sought, Status};
use connectors_core::service::McpConnectionsService;
use connectors_outbound::mcp_runtime::UserMcpTools;
use macro_user_id::user_id::MacroUserIdStr;
use rootcause::report;
use serde::Deserialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::sync::Arc;

#[cfg(test)]
mod test;

/// Jobs the overview lists.
const LISTED_JOBS: u32 = 50;

/// The fleet at `server`, reached as each person through their connection.
pub struct McpPrintFleet<S> {
    connections: Arc<S>,
    server: Option<ServerUrl>,
    reviewer: Option<Reviewer>,
}

impl<S> Clone for McpPrintFleet<S> {
    fn clone(&self) -> Self {
        Self {
            connections: self.connections.clone(),
            server: self.server.clone(),
            reviewer: self.reviewer.clone(),
        }
    }
}

#[derive(Deserialize)]
struct Printers {
    printers: Vec<Printer>,
}

#[derive(Deserialize)]
struct Jobs {
    jobs: Vec<PrintJobSummary>,
}

impl<S: McpConnectionsService<Tools = UserMcpTools>> McpPrintFleet<S> {
    /// The fleet at `server`; `None` when the deployment names none.
    pub fn new(connections: S, server: Option<ServerUrl>) -> Self {
        Self {
            connections: Arc::new(connections),
            server,
            reviewer: None,
        }
    }

    /// Enable only the configured, read-only part reviewer.
    pub fn with_reviewer(mut self, reviewer: Option<Reviewer>) -> Self {
        self.reviewer = reviewer;
        self
    }

    /// The person's fleet tools, or where they stand when they have none.
    async fn dial(
        &self,
        user: &MacroUserIdStr<'static>,
    ) -> Result<Result<UserMcpTools, FleetOverview>, FleetError> {
        let Some(server) = &self.server else {
            return Ok(Err(FleetOverview::NotConfigured));
        };
        let key = ConnectorKey::Server(server.clone());
        let connections = self
            .connections
            .connections_to(user, Sought::Servers)
            .await
            .map_err(|error| FleetError::Unavailable(report!("{error}").into_dynamic()))?;

        let handle = connections.handles().find(|handle| *handle.key() == key);
        let Some(handle) = handle else {
            return Ok(Err(match connections.status(&key) {
                Status::NeedsReauth => FleetOverview::NeedsSignIn,
                Status::Connected | Status::Disabled | Status::NotConnected => {
                    FleetOverview::NotConnected {
                        server_url: server.to_string(),
                    }
                }
            }));
        };

        // A server that does not answer comes back with no tools, not an error.
        let tools = self.connections.toolset(std::slice::from_ref(handle)).await;
        if tools.is_empty() {
            return Err(FleetError::Unavailable(
                report!("the fleet's MCP server did not list its tools").into_dynamic(),
            ));
        }

        Ok(Ok(tools))
    }

    async fn job_call(
        &self,
        user: &MacroUserIdStr<'static>,
        tool: &str,
        arguments: Value,
    ) -> Result<PrintJob, FleetError> {
        let tools = self
            .dial(user)
            .await?
            .map_err(|_| FleetError::NotConnected)?;

        call(&tools, user, tool, arguments).await
    }
}

impl<S: McpConnectionsService<Tools = UserMcpTools>> PrintFleet for McpPrintFleet<S> {
    #[tracing::instrument(name = "print_fleet.overview", skip_all, err)]
    async fn overview(&self, user: &MacroUserIdStr<'static>) -> Result<FleetOverview, FleetError> {
        let tools = match self.dial(user).await? {
            Ok(tools) => tools,
            Err(unconnected) => return Ok(unconnected),
        };
        let printers: Printers = call(&tools, user, "list_printers", json!({})).await?;
        let jobs: Jobs = call(
            &tools,
            user,
            "list_print_jobs",
            json!({ "limit": LISTED_JOBS }),
        )
        .await?;

        Ok(FleetOverview::Connected {
            printers: printers.printers,
            jobs: jobs.jobs,
        })
    }

    #[tracing::instrument(name = "print_fleet.parts", skip_all, err)]
    async fn parts(
        &self,
        user: &MacroUserIdStr<'static>,
        project: &str,
        entry: &str,
        offset: u32,
    ) -> Result<GeneratedParts, FleetError> {
        let tools = self
            .dial(user)
            .await?
            .map_err(|_| FleetError::NotConnected)?;
        call(
            &tools,
            user,
            "list_generated_parts",
            json!({"project":project, "entry":entry, "offset":offset}),
        )
        .await
    }

    async fn harness_control(
        &self,
        user: &MacroUserIdStr<'static>,
        query: serde_json::Value,
    ) -> Result<serde_json::Value, FleetError> {
        self.reviewer
            .as_ref()
            .ok_or_else(|| FleetError::Refused("Control unavailable".into()))?
            .control(&user.to_string(), query)
            .await
    }

    async fn plan(
        &self,
        user: &MacroUserIdStr<'static>,
        question: &str,
    ) -> Result<crate::domain::models::PlanningResult, FleetError> {
        self.reviewer
            .as_ref()
            .ok_or_else(|| FleetError::Refused("Planning is disabled".to_owned()))?
            .plan(&user.to_string(), question)
            .await
    }

    #[tracing::instrument(name = "print_fleet.review_part", skip_all, err)]
    async fn review_part(
        &self,
        user: &MacroUserIdStr<'static>,
        mesh_id: &str,
        question: &str,
    ) -> Result<String, FleetError> {
        let reviewer = self
            .reviewer
            .as_ref()
            .ok_or_else(|| FleetError::Refused("Part review is disabled".to_owned()))?;
        let tools = self
            .dial(user)
            .await?
            .map_err(|_| FleetError::NotConnected)?;
        let geometry: Value = call(
            &tools,
            user,
            "inspect_part_geometry",
            json!({"mesh_id":mesh_id}),
        )
        .await?;
        if !geometry["geometry"]["size_mm"].is_array() {
            return Err(FleetError::Refused("No saved geometry".to_owned()));
        }
        let profiles = call(&tools, user, "list_printer_profiles", json!({})).await?;
        let options = call(&tools, user, "get_slicing_options", json!({})).await?;
        reviewer.review(question, geometry, profiles, options).await
    }

    #[tracing::instrument(name = "print_fleet.part_file", skip_all, err)]
    async fn part_file(
        &self,
        user: &MacroUserIdStr<'static>,
        mesh_id: &str,
    ) -> Result<GeneratedPartFile, FleetError> {
        let tools = self
            .dial(user)
            .await?
            .map_err(|_| FleetError::NotConnected)?;
        call(
            &tools,
            user,
            "download_generated_part",
            json!({"mesh_id":mesh_id}),
        )
        .await
    }

    #[tracing::instrument(name = "print_fleet.job", skip_all, err)]
    async fn job(
        &self,
        user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> Result<PrintJob, FleetError> {
        self.job_call(user, "get_print_job", json!({ "job_id": job.as_str() }))
            .await
    }

    #[tracing::instrument(name = "print_fleet.send", skip_all, err)]
    async fn send(
        &self,
        user: &MacroUserIdStr<'static>,
        job: &JobId,
        printer_id: &str,
    ) -> Result<PrintJob, FleetError> {
        self.job_call(
            user,
            "send_print_job",
            json!({ "job_id": job.as_str(), "printer_id": printer_id }),
        )
        .await
    }

    #[tracing::instrument(name = "print_fleet.start", skip_all, err)]
    async fn start(
        &self,
        user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> Result<PrintJob, FleetError> {
        self.job_call(
            user,
            "start_print",
            json!({ "job_id": job.as_str(), "approved": true }),
        )
        .await
    }

    #[tracing::instrument(name = "print_fleet.cancel", skip_all, err)]
    async fn cancel(
        &self,
        user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> Result<PrintJob, FleetError> {
        self.job_call(user, "cancel_print_job", json!({ "job_id": job.as_str() }))
            .await
    }
}

/// Call one of the fleet's tools and read its answer as `T`.
async fn call<T: DeserializeOwned>(
    tools: &UserMcpTools,
    user: &MacroUserIdStr<'static>,
    tool: &str,
    arguments: Value,
) -> Result<T, FleetError> {
    // Tools are listed as `mcp__<server name>__<tool>`; the person chose the
    // server's name, and only this server was dialed.
    let suffix = format!("__{tool}");
    let name = tools
        .catalog()
        .into_iter()
        .map(|listed| listed.name)
        .find(|name| name.ends_with(&suffix))
        .ok_or_else(|| {
            FleetError::Unavailable(report!("the fleet has no `{tool}` tool").into_dynamic())
        })?;
    let answer = tools
        .try_tool_call((), RequestContext::new(user.clone()), &name, &arguments)
        .await
        .map_err(|error| FleetError::Unavailable(report!("{error}").into_dynamic()))?
        .map_err(|error| FleetError::Refused(error.description))?;

    decode(answer)
        .map_err(|error| FleetError::Unavailable(report!("`{tool}`: {error}").into_dynamic()))
}

/// The fleet answers JSON as text, or as structured content.
fn decode<T: DeserializeOwned>(answer: Value) -> serde_json::Result<T> {
    match answer {
        Value::String(text) => serde_json::from_str(&text),
        structured => serde_json::from_value(structured),
    }
}
