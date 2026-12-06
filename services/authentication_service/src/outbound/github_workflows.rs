use std::{sync::LazyLock, time::Duration};

use reqwest::{StatusCode, header};
use serde::{Deserialize, Serialize};

static GITHUB: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .user_agent("Macro")
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .expect("GitHub HTTP client configuration is valid")
});

#[derive(Deserialize, Serialize, utoipa::ToSchema)]
pub(crate) struct GithubWorkflowRun {
    id: u64,
    run_number: u64,
    name: Option<String>,
    display_title: String,
    head_branch: Option<String>,
    status: Option<String>,
    conclusion: Option<String>,
    created_at: String,
    updated_at: String,
    run_started_at: Option<String>,
}

#[derive(Deserialize, Serialize, utoipa::ToSchema)]
pub(crate) struct GithubWorkflowRuns {
    workflow_runs: Vec<GithubWorkflowRun>,
}

#[tracing::instrument(skip_all)]
pub(crate) async fn fetch_runs(
    repository: &str,
    token: &str,
) -> Result<GithubWorkflowRuns, StatusCode> {
    let response = GITHUB
        .get(format!(
            "https://api.github.com/repos/{repository}/actions/runs"
        ))
        .query(&[("per_page", 50)])
        .header(header::ACCEPT, "application/vnd.github+json")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| {
            tracing::warn!(
                timeout = error.is_timeout(),
                "GitHub Actions request failed"
            );
            StatusCode::BAD_GATEWAY
        })?;

    let status = response.status();
    let rate_limited = response.headers().contains_key(header::RETRY_AFTER)
        || response
            .headers()
            .get("x-ratelimit-remaining")
            .is_some_and(|value| value == "0");
    match status {
        StatusCode::OK => response.json().await.map_err(|_| {
            tracing::warn!("could not decode GitHub workflow runs");
            StatusCode::BAD_GATEWAY
        }),
        StatusCode::UNAUTHORIZED => Err(StatusCode::PRECONDITION_REQUIRED),
        StatusCode::FORBIDDEN if rate_limited => Err(StatusCode::TOO_MANY_REQUESTS),
        StatusCode::FORBIDDEN | StatusCode::NOT_FOUND => Err(StatusCode::FORBIDDEN),
        StatusCode::TOO_MANY_REQUESTS => Err(StatusCode::TOO_MANY_REQUESTS),
        status => {
            tracing::warn!(status = status.as_u16(), "GitHub Actions returned an error");
            Err(StatusCode::BAD_GATEWAY)
        }
    }
}
