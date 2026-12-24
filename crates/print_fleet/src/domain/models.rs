//! Printers and print jobs. The fleet answers these shapes, and the web
//! receives them unchanged except for the fields left out here.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use utoipa::ToSchema;

/// A print job's id.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct JobId(String);

impl JobId {
    /// Accept an id made only of letters and digits, as the fleet's are.
    pub fn parse(id: &str) -> Option<Self> {
        let valid = (1..=64).contains(&id.len())
            && id
                .chars()
                .all(|character| character.is_ascii_alphanumeric());

        valid.then(|| Self(id.to_owned()))
    }

    /// The id as the fleet spells it.
    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// How far a part is from mesh to finished print.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum PrintJobStage {
    /// The mesh arrived.
    Received,
    /// Measuring the mesh.
    Analyzing,
    /// Choosing orientation and slicing settings.
    Planning,
    /// Turning the mesh into G-code.
    Slicing,
    /// Ready to send to a printer.
    Sliced,
    /// Uploading to a printer.
    Sending,
    /// The printer confirmed it has the file. Nothing moves yet.
    OnPrinter,
    /// Printing.
    Printing,
    /// The print finished.
    Complete,
    /// A stage failed; the job's error says which.
    Failed,
    /// Someone stopped it.
    Cancelled,
    /// A stage added to the fleet after this build.
    #[serde(other)]
    Unknown,
}

/// A printer the person can use.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct Printer {
    /// The printer's id.
    pub id: String,
    /// The printer's name.
    pub name: String,
    /// Whether it is connected to the fleet now.
    #[serde(default)]
    pub online: bool,
    /// What it reports it is doing, such as `standby` or `printing`.
    pub state: Option<String>,
    /// Percent of the current print that is done.
    pub progress: Option<f64>,
    /// The file it is printing.
    pub filename: Option<String>,
    /// Time left in the current print, as text.
    #[serde(alias = "timeRemaining")]
    pub time_remaining: Option<String>,
}

/// One row of the job list.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PrintJobSummary {
    /// The job's id.
    pub id: String,
    /// The part's name.
    pub name: String,
    /// Where it is now.
    pub stage: PrintJobStage,
    /// What went wrong, for a failed job.
    pub error: Option<String>,
    /// The material asked for.
    pub material: Option<String>,
    /// The slicer's print time estimate, as text.
    pub estimated_time: Option<String>,
    /// The printer it was sent to.
    pub printer: Option<String>,
    /// Percent printed.
    pub print_progress: Option<f64>,
    /// When it was created, RFC 3339.
    pub created_at: String,
    /// When it last changed, RFC 3339.
    pub updated_at: String,
}

/// Everything about one job.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PrintJob {
    /// The job's id.
    pub id: String,
    /// The part's name.
    pub name: String,
    /// Where it is now.
    pub stage: PrintJobStage,
    /// What went wrong, for a failed job.
    pub error: Option<String>,
    /// What was asked for.
    pub request: PrintRequest,
    /// The measured mesh, once analysed.
    pub geometry: Option<PartGeometry>,
    /// The chosen orientation and settings, once planned.
    pub plan: Option<PrintPlan>,
    /// Slicing progress and result.
    pub slice: Option<SliceState>,
    /// The printer it was sent to.
    pub printer: Option<JobPrinter>,
    /// What happened, oldest first.
    #[serde(default)]
    pub events: Vec<PrintJobEvent>,
    /// When it was created, RFC 3339.
    pub created_at: String,
    /// When it last changed, RFC 3339.
    pub updated_at: String,
}

/// What the person or agent who submitted a part asked for.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PrintRequest {
    /// The material.
    pub material: Option<String>,
    /// The quality preset.
    pub quality: Option<String>,
    /// What the part is for: loads, fits, finish.
    pub part_context: Option<String>,
}

/// A mesh's measurements.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PartGeometry {
    /// Width, depth and height in millimetres, as modelled.
    #[serde(default)]
    pub size_mm: Vec<f64>,
    /// Volume in cubic millimetres.
    pub volume_mm3: Option<f64>,
}

/// How a part will be printed, and why.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PrintPlan {
    /// Which model axis points up.
    pub orientation: Option<String>,
    /// Settings that differ from the presets, by the fleet's setting key.
    #[serde(default)]
    #[schema(value_type = BTreeMap<String, String>)]
    pub changed: BTreeMap<String, SettingValue>,
    /// Slicer engine options set on top, by engine key.
    #[serde(default)]
    #[schema(value_type = BTreeMap<String, String>)]
    pub engine_settings: BTreeMap<String, SettingValue>,
    /// The planner's reasons.
    pub rationale: Option<String>,
    /// What to check before printing.
    #[serde(default)]
    pub warnings: Vec<String>,
}

/// A setting's value, sent to the web as text.
#[derive(Clone, Debug, PartialEq)]
pub struct SettingValue(String);

impl<'de> Deserialize<'de> for SettingValue {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let text = match serde_json::Value::deserialize(deserializer)? {
            serde_json::Value::String(text) => text,
            other => other.to_string(),
        };

        Ok(Self(text))
    }
}

impl Serialize for SettingValue {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.0)
    }
}

/// Slicing progress and result.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct SliceState {
    /// Percent sliced.
    pub progress: Option<f64>,
    /// Size of the G-code file.
    pub gcode_bytes: Option<u64>,
    /// The slicer's summary, once sliced.
    pub result: Option<SliceResult>,
}

/// What the slicer produced.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct SliceResult {
    /// Layers in the print.
    pub layer_count: Option<u64>,
    /// Print time estimate, as text.
    pub estimated_time_formatted: Option<String>,
}

/// The printer a job was sent to.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct JobPrinter {
    /// The printer's id.
    pub id: String,
    /// The printer's name.
    pub name: String,
    /// What the printer last reported about this print.
    pub state: Option<String>,
    /// Percent printed.
    pub progress: Option<f64>,
    /// Time left, as text.
    pub time_remaining: Option<String>,
}

/// One entry of a job's log.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
pub struct PrintJobEvent {
    /// When it happened, RFC 3339.
    pub at: String,
    /// The stage the job was in.
    pub stage: PrintJobStage,
    /// What happened.
    pub message: String,
}

/// Where the person stands with the fleet, and what it holds when connected.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum FleetOverview {
    /// This deployment names no fleet.
    NotConfigured,
    /// The person has not connected the fleet, or turned the connection off.
    NotConnected {
        /// The address to add as a custom server.
        server_url: String,
    },
    /// The person's sign-in to the fleet no longer works.
    NeedsSignIn,
    /// Connected.
    Connected {
        /// Printers the person can use.
        printers: Vec<Printer>,
        /// Their print jobs, newest first.
        jobs: Vec<PrintJobSummary>,
    },
}

/// A page of private generated parts, newest first.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct GeneratedParts {
    /// Saved versions in this entry.
    pub parts: Vec<GeneratedPart>,
    /// Whether another page exists.
    pub more: bool,
}

/// Source identity supplied when the part was saved.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct PartSource {
    /// Repository name.
    pub repository: String,
    /// Revision of the parent mesh.
    pub commit: String,
    /// Path within that repository.
    pub path: String,
}

/// Plane used for the last cut, before bed placement.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct PartCut {
    /// Point in STL coordinates, millimetres.
    pub point: [f64; 3],
    /// Unit vector toward the positive side.
    pub normal: [f64; 3],
    /// Positive or negative half.
    pub keep: String,
}

/// A Fleet-owned STL, independent of the original project tree.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct GeneratedPart {
    /// Persistent handle for Fleet geometry tools.
    pub mesh_id: String,
    /// STL filename.
    pub filename: String,
    /// Time saved, UTC.
    pub created_at: String,
    /// Output digest.
    pub sha256: String,
    /// Mesh digest before the last operation.
    pub input_sha256: String,
    /// Bounding box spans in model axes.
    pub size_mm: [f64; 3],
    /// Verified source supplied by the caller.
    pub source: PartSource,
    /// Last plane operation, if present.
    pub cut: Option<PartCut>,
    /// Most recent retained job in this account.
    pub job_id: Option<String>,
}

/// A requested STL download, kept out of the listing.
#[derive(Debug, Serialize, Deserialize, ToSchema)]
pub struct GeneratedPartFile {
    /// Encoded STL.
    pub mesh_base64: String,
    /// Output digest.
    pub sha256: String,
}

/// Core planning response with the routing and usage information it actually returned.
#[derive(serde::Serialize, utoipa::ToSchema, Default)]
pub struct PlanningResult {
    /// Read-only planning advice.
    pub advice: String,
    /// Selected routing tier, when Core reports one.
    pub tier: Option<String>,
    /// Routing decision source.
    pub route_source: Option<String>,
    /// Provider alias returned by the router.
    pub provider: Option<String>,
    /// Model reported by Core.
    pub model: Option<String>,
    /// Reported input tokens.
    pub prompt_tokens: Option<u64>,
    /// Reported output tokens.
    pub completion_tokens: Option<u64>,
    /// Opaque request session, distinct from any agent session.
    pub session: String,
}
