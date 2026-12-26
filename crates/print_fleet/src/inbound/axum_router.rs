//! `/fleet`: a person's printers and print jobs.
//!
//! Reading is open to anything signed in as the person. Sending, starting
//! and cancelling take the person: a program running with their access asks
//! through its own tools, where approvals and its scope apply.

use crate::domain::models::{FleetOverview, GeneratedPartFile, GeneratedParts, JobId, PrintJob};
use crate::domain::ports::{FleetError, PrintFleet};
use axum::{
    Json, Router,
    extract::{FromRef, FromRequestParts, Path, State},
    http::{StatusCode, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use macro_authorization_core::ports::MacroAuthorizationService;
use macro_authorization_inbound::{
    MacroAuthorizationExtractor, MacroAuthorizationState, UserOnly, is_program_run,
};
use macro_user_id::user_id::MacroUserIdStr;
use model_error_response::ErrorResponse;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use utoipa::ToSchema;

#[cfg(test)]
mod test;

/// What the `/fleet` routes run on.
pub struct FleetRouterState<F, Auth> {
    fleet: Arc<F>,
    authorization_state: MacroAuthorizationState<Auth>,
}

impl<F, Auth> Clone for FleetRouterState<F, Auth> {
    fn clone(&self) -> Self {
        Self {
            fleet: self.fleet.clone(),
            authorization_state: self.authorization_state.clone(),
        }
    }
}

impl<F, Auth> FromRef<FleetRouterState<F, Auth>> for MacroAuthorizationState<Auth> {
    fn from_ref(state: &FleetRouterState<F, Auth>) -> Self {
        state.authorization_state.clone()
    }
}

impl<F: PrintFleet, Auth: MacroAuthorizationService> FleetRouterState<F, Auth> {
    /// The routes over `fleet`.
    pub fn new(fleet: F, authorization_state: MacroAuthorizationState<Auth>) -> Self {
        Self {
            fleet: Arc::new(fleet),
            authorization_state,
        }
    }
}

/// The authenticated `/fleet` routes.
pub fn fleet_router<F, Auth, Global>(state: FleetRouterState<F, Auth>) -> Router<Global>
where
    F: PrintFleet,
    Auth: MacroAuthorizationService,
    Global: Send + Sync,
{
    Router::new()
        .route(
            "/orchestration/harness",
            post(harness_control::<F, Auth>).layer(axum::extract::DefaultBodyLimit::max(4096)),
        )
        .route(
            "/orchestration/plan",
            post(plan_work::<F, Auth>).layer(axum::extract::DefaultBodyLimit::max(65536)),
        )
        .route("/fleet", get(get_fleet::<F, Auth>))
        .route(
            "/fleet/parts/{project}/{entry}/{offset}",
            get(list_generated_parts::<F, Auth>),
        )
        .route(
            "/fleet/parts/{mesh_id}",
            get(download_generated_part::<F, Auth>),
        )
        .route(
            "/fleet/parts/{mesh_id}/review",
            post(review_part::<F, Auth>).layer(axum::extract::DefaultBodyLimit::max(16384)),
        )
        .route("/fleet/jobs/{job_id}", get(get_fleet_job::<F, Auth>))
        .route("/fleet/jobs/{job_id}/send", post(send_fleet_job::<F, Auth>))
        .route(
            "/fleet/jobs/{job_id}/start",
            post(start_fleet_job::<F, Auth>),
        )
        .route(
            "/fleet/jobs/{job_id}/cancel",
            post(cancel_fleet_job::<F, Auth>),
        )
        .with_state(state)
}

/// Why a `/fleet` request failed.
#[derive(Debug, thiserror::Error)]
pub enum FleetHttpError {
    /// The path names no job.
    #[error("no such print job")]
    UnknownJob,
    /// The fleet refused or failed.
    #[error(transparent)]
    Fleet(#[from] FleetError),
}

impl IntoResponse for FleetHttpError {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::UnknownJob => StatusCode::NOT_FOUND,
            Self::Fleet(FleetError::NotConnected | FleetError::Refused(_)) => StatusCode::CONFLICT,
            Self::Fleet(FleetError::Unavailable(_)) => StatusCode::BAD_GATEWAY,
        };
        // The report can quote the server's answer; it stays in the trace.
        let message = match &self {
            Self::Fleet(FleetError::Unavailable(_)) => "the fleet could not be reached".to_owned(),
            other => other.to_string(),
        };

        (
            status,
            Json(ErrorResponse {
                message: message.into(),
            }),
        )
            .into_response()
    }
}

/// The signed-in person themself, never a program running with their access.
pub struct Person(MacroUserIdStr<'static>);

impl<F, Auth> FromRequestParts<FleetRouterState<F, Auth>> for Person
where
    F: PrintFleet,
    Auth: MacroAuthorizationService,
{
    type Rejection = Response;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &FleetRouterState<F, Auth>,
    ) -> Result<Self, Self::Rejection> {
        let user = MacroAuthorizationExtractor::<Auth, UserOnly>::from_request_parts(parts, state)
            .await
            .map_err(IntoResponse::into_response)?
            .authorization;
        if is_program_run(user.attribution(), &parts.headers) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(ErrorResponse {
                    message: "an agent's program cannot change prints here".into(),
                }),
            )
                .into_response());
        }

        Ok(Self(user.macro_user_id))
    }
}

/// The printer to send a job to.
#[derive(Clone, Debug, Serialize, Deserialize, ToSchema)]
pub struct SendFleetJobRequest {
    /// A printer's id from `GET /fleet`.
    pub printer_id: String,
}

fn job_id(path: &str) -> Result<JobId, FleetHttpError> {
    JobId::parse(path).ok_or(FleetHttpError::UnknownJob)
}

#[utoipa::path(
    get,
    path = "/fleet",
    tag = "fleet",
    operation_id = "get_fleet",
    responses(
        (status = 200, body = FleetOverview),
        (status = 401, body = String),
        (status = 502, body = ErrorResponse),
    )
)]
/// The person's printers and print jobs, or how they stand with the fleet
/// when it is not connected.
#[tracing::instrument(skip_all, err)]
pub async fn get_fleet<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
) -> Result<Json<FleetOverview>, FleetHttpError> {
    let overview = state
        .fleet
        .overview(&user.authorization.macro_user_id)
        .await?;

    Ok(Json(overview))
}

#[utoipa::path(
    get,
    path = "/fleet/jobs/{job_id}",
    tag = "fleet",
    operation_id = "get_fleet_job",
    params(("job_id" = String, Path, description = "The print job")),
    responses(
        (status = 200, body = PrintJob),
        (status = 401, body = String),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse, description = "Not connected, or the fleet refused"),
        (status = 502, body = ErrorResponse),
    )
)]
/// One print job: its plan, slice, printer and log.
#[tracing::instrument(skip_all, err)]
pub async fn get_fleet_job<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    Path(job): Path<String>,
) -> Result<Json<PrintJob>, FleetHttpError> {
    let job = job_id(&job)?;
    let job = state
        .fleet
        .job(&user.authorization.macro_user_id, &job)
        .await?;

    Ok(Json(job))
}

#[utoipa::path(
    post,
    path = "/fleet/jobs/{job_id}/send",
    tag = "fleet",
    operation_id = "send_fleet_job",
    params(("job_id" = String, Path, description = "The print job")),
    request_body = SendFleetJobRequest,
    responses(
        (status = 200, body = PrintJob),
        (status = 401, body = String),
        (status = 403, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse, description = "Not connected, or the fleet refused"),
        (status = 502, body = ErrorResponse),
    )
)]
/// Upload a sliced job to a printer. Nothing moves.
#[tracing::instrument(skip_all, err)]
pub async fn send_fleet_job<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    Person(user): Person,
    Path(job): Path<String>,
    Json(body): Json<SendFleetJobRequest>,
) -> Result<Json<PrintJob>, FleetHttpError> {
    let job = job_id(&job)?;

    Ok(Json(state.fleet.send(&user, &job, &body.printer_id).await?))
}

#[utoipa::path(
    post,
    path = "/fleet/jobs/{job_id}/start",
    tag = "fleet",
    operation_id = "start_fleet_job",
    params(("job_id" = String, Path, description = "The print job")),
    responses(
        (status = 200, body = PrintJob),
        (status = 401, body = String),
        (status = 403, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse, description = "Not connected, or the fleet refused"),
        (status = 502, body = ErrorResponse),
    )
)]
/// Start the print. A real machine moves: the web asks the person first.
#[tracing::instrument(skip_all, err)]
pub async fn start_fleet_job<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    Person(user): Person,
    Path(job): Path<String>,
) -> Result<Json<PrintJob>, FleetHttpError> {
    let job = job_id(&job)?;

    Ok(Json(state.fleet.start(&user, &job).await?))
}

#[utoipa::path(
    post,
    path = "/fleet/jobs/{job_id}/cancel",
    tag = "fleet",
    operation_id = "cancel_fleet_job",
    params(("job_id" = String, Path, description = "The print job")),
    responses(
        (status = 200, body = PrintJob),
        (status = 401, body = String),
        (status = 403, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse, description = "Not connected, or the fleet refused"),
        (status = 502, body = ErrorResponse),
    )
)]
/// Stop a job before it prints. A running print is stopped at the machine.
#[tracing::instrument(skip_all, err)]
pub async fn cancel_fleet_job<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    Person(user): Person,
    Path(job): Path<String>,
) -> Result<Json<PrintJob>, FleetHttpError> {
    let job = job_id(&job)?;

    Ok(Json(state.fleet.cancel(&user, &job).await?))
}

#[utoipa::path(get, path="/fleet/parts/{project}/{entry}/{offset}", tag="fleet", operation_id="list_generated_parts",
    params(("project"=String, Path),("entry"=String, Path),("offset"=u32, Path)),
    responses((status=200,body=GeneratedParts),(status=409,body=ErrorResponse),(status=502,body=ErrorResponse)))]
/// List saved parts through the signed-in person's Fleet connection.
pub async fn list_generated_parts<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
    Path((project, entry, offset)): Path<(String, String, u32)>,
) -> Result<Json<GeneratedParts>, FleetHttpError> {
    Ok(Json(
        state
            .fleet
            .parts(&user.authorization.macro_user_id, &project, &entry, offset)
            .await?,
    ))
}

#[utoipa::path(get, path="/fleet/parts/{mesh_id}", tag="fleet", operation_id="download_generated_part",
    params(("mesh_id"=String, Path)),
    responses((status=200,body=GeneratedPartFile),(status=409,body=ErrorResponse),(status=502,body=ErrorResponse)))]
/// Get one private STL for review or export.
pub async fn download_generated_part<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    Person(user): Person,
    Path(mesh_id): Path<String>,
) -> Result<impl IntoResponse, FleetHttpError> {
    let file = state.fleet.part_file(&user, &mesh_id).await?;
    Ok((
        [(axum::http::header::CACHE_CONTROL, "private, no-store")],
        Json(file),
    ))
}

/// An explicit question about one saved part.
#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct PartReviewRequest {
    /// User-supplied requirements, at most 4000 characters.
    pub question: String,
}

/// Read-only planning advice.
#[derive(Serialize, ToSchema)]
pub struct PartReview {
    /// Plain text from the configured model.
    pub advice: String,
}

/// Bounded planning request. Only an authenticated person may submit it.
#[derive(Deserialize, ToSchema)]
pub struct PlanningRequest {
    /// A question with optional conversation and app context, at most 48,000 bytes.
    pub question: String,
}

#[tracing::instrument(skip_all, err)]
async fn harness_control<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    Person(user): Person,
    Json(query): Json<serde_json::Value>,
) -> Result<impl IntoResponse, FleetHttpError> {
    let report = state.fleet.harness_control(&user, query).await?;
    Ok((
        [(axum::http::header::CACHE_CONTROL, "private, no-store")],
        Json(report),
    ))
}

#[utoipa::path(post,path="/orchestration/plan",tag="orchestration",operation_id="plan_work",request_body=PlanningRequest,responses((status=200,body=crate::domain::models::PlanningResult),(status=409,body=ErrorResponse),(status=502,body=ErrorResponse)))]
/// Suggest a plan. No user credentials or executable tools are forwarded to the model.
pub async fn plan_work<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    Person(user): Person,
    Json(input): Json<PlanningRequest>,
) -> Result<impl IntoResponse, FleetHttpError> {
    if input.question.trim().is_empty() || input.question.len() > 48000 {
        return Err(FleetError::Refused("Invalid planning input".to_owned()).into());
    }
    let advice = state.fleet.plan(&user, &input.question).await?;
    Ok((
        [(axum::http::header::CACHE_CONTROL, "private, no-store")],
        Json(advice),
    ))
}

#[utoipa::path(post,path="/fleet/parts/{mesh_id}/review",tag="fleet",operation_id="review_part",params(("mesh_id"=String,Path)),request_body=PartReviewRequest,responses((status=200,body=PartReview),(status=409,body=ErrorResponse),(status=502,body=ErrorResponse)))]
/// Review one saved part using the person's Fleet connection.
pub async fn review_part<F: PrintFleet, Auth: MacroAuthorizationService>(
    State(state): State<FleetRouterState<F, Auth>>,
    Person(user): Person,
    Path(mesh_id): Path<String>,
    Json(input): Json<PartReviewRequest>,
) -> Result<impl IntoResponse, FleetHttpError> {
    if !mesh_id
        .strip_prefix("part_")
        .is_some_and(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        || input.question.chars().count() > 4000
    {
        return Err(FleetError::Refused("Invalid part or question".to_owned()).into());
    }
    let advice = state
        .fleet
        .review_part(&user, &mesh_id, &input.question)
        .await?;
    Ok((
        [(axum::http::header::CACHE_CONTROL, "private, no-store")],
        Json(PartReview { advice }),
    ))
}
