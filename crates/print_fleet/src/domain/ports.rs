//! The port to the fleet.

use crate::domain::models::{FleetOverview, GeneratedPartFile, GeneratedParts, JobId, PrintJob};
use macro_user_id::user_id::MacroUserIdStr;

/// Why a fleet request failed.
#[derive(Debug, thiserror::Error)]
pub enum FleetError {
    /// The person has no working connection to the fleet.
    #[error("connect the fleet first")]
    NotConnected,
    /// The fleet refused, with its reason.
    #[error("{0}")]
    Refused(String),
    /// The fleet could not be reached, or answered something unreadable.
    #[error("the fleet could not be reached: {0:?}")]
    Unavailable(rootcause::Report),
}

/// One person's view of the fleet and what they can do in it.
pub trait PrintFleet: Send + Sync + 'static {
    /// Whether they are connected, with their printers and jobs if so.
    fn overview(
        &self,
        user: &MacroUserIdStr<'static>,
    ) -> impl Future<Output = Result<FleetOverview, FleetError>> + Send;

    /// The person's saved parts for one Project Dex entry.
    fn parts(
        &self,
        user: &MacroUserIdStr<'static>,
        project: &str,
        entry: &str,
        offset: u32,
    ) -> impl Future<Output = Result<GeneratedParts, FleetError>> + Send;

    /// Read scoped routing reports or submit a version-checked operator decision.
    fn harness_control(
        &self,
        _user: &MacroUserIdStr<'static>,
        _query: serde_json::Value,
    ) -> impl Future<Output = Result<serde_json::Value, FleetError>> + Send {
        async { Err(FleetError::Refused("Operator access required".into())) }
    }

    /// Plan work for an authenticated person without calling any connected tools.
    fn plan(
        &self,
        user: &MacroUserIdStr<'static>,
        question: &str,
    ) -> impl Future<Output = Result<crate::domain::models::PlanningResult, FleetError>> + Send;

    /// Request advice for the person's saved part. No printer action.
    fn review_part(
        &self,
        user: &MacroUserIdStr<'static>,
        mesh_id: &str,
        question: &str,
    ) -> impl Future<Output = Result<String, FleetError>> + Send;

    /// Download a saved STL through the same connection.
    fn part_file(
        &self,
        user: &MacroUserIdStr<'static>,
        mesh_id: &str,
    ) -> impl Future<Output = Result<GeneratedPartFile, FleetError>> + Send;

    /// One job in full.
    fn job(
        &self,
        user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> impl Future<Output = Result<PrintJob, FleetError>> + Send;

    /// Upload a sliced job to a printer. Returns once the printer confirms
    /// it has the file; nothing moves.
    fn send(
        &self,
        user: &MacroUserIdStr<'static>,
        job: &JobId,
        printer_id: &str,
    ) -> impl Future<Output = Result<PrintJob, FleetError>> + Send;

    /// Start printing a job on the printer that holds it. A machine moves:
    /// call this only for a person who just agreed to it.
    fn start(
        &self,
        user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> impl Future<Output = Result<PrintJob, FleetError>> + Send;

    /// Stop a job that is planning, slicing or waiting. A running print is
    /// not stopped.
    fn cancel(
        &self,
        user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> impl Future<Output = Result<PrintJob, FleetError>> + Send;
}
