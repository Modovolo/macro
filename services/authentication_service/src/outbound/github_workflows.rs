use std::{sync::LazyLock, time::Duration};

use reqwest::{Response, StatusCode, header};
use serde::{Deserialize, Serialize, de::DeserializeOwned};

const ACTIVE_STATUSES: [&str; 5] = ["in_progress", "queued", "waiting", "pending", "requested"];
const MAX_ACTIVE_PAGES: u32 = 10;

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

#[derive(Serialize, utoipa::ToSchema)]
pub(crate) struct GithubWorkflowRepositories {
    repositories: Vec<String>,
    next_page: Option<u32>,
}

#[derive(Deserialize)]
struct Repository {
    full_name: String,
}

#[tracing::instrument(skip_all)]
pub(crate) async fn fetch_runs(
    repository: &str,
    token: &str,
    active: bool,
) -> Result<GithubWorkflowRuns, StatusCode> {
    let request = GITHUB.get(format!(
        "https://api.github.com/repos/{repository}/actions/runs"
    ));
    if !active {
        return decode(send(request.query(&[("per_page", 50)]), token).await?).await;
    }

    // GitHub accepts one status at a time. Fetch every active status independently
    // of the recent-history limit and deduplicate runs changing status mid-fetch.
    let pages = futures::future::try_join_all(
        ACTIVE_STATUSES.map(|status| fetch_active_status(&request, token, status)),
    )
    .await?;
    let mut seen = std::collections::HashSet::new();
    let workflow_runs = pages
        .into_iter()
        .flatten()
        .filter(|run| seen.insert(run.id))
        .collect();
    Ok(GithubWorkflowRuns { workflow_runs })
}

async fn fetch_active_status(
    request: &reqwest::RequestBuilder,
    token: &str,
    status: &str,
) -> Result<Vec<GithubWorkflowRun>, StatusCode> {
    let mut runs = Vec::new();
    for page in 1..=MAX_ACTIVE_PAGES {
        let request = request.try_clone().ok_or(StatusCode::BAD_GATEWAY)?;
        let response = send(
            request
                .query(&[("status", status)])
                .query(&[("per_page", 100), ("page", page)]),
            token,
        )
        .await?;
        let more = has_next_page(&response);
        let result: GithubWorkflowRuns = decode(response).await?;
        runs.extend(result.workflow_runs.into_iter().filter(|run| {
            run.status
                .as_deref()
                .is_some_and(|status| ACTIVE_STATUSES.contains(&status))
                && run.conclusion.is_none()
        }));
        if !more {
            return Ok(runs);
        }
    }
    // Never present a partial active list as a complete one.
    tracing::warn!("GitHub Actions exceeded the active run page limit");
    Err(StatusCode::BAD_GATEWAY)
}

#[tracing::instrument(skip_all)]
pub(crate) async fn fetch_repositories(
    token: &str,
    page: u32,
) -> Result<GithubWorkflowRepositories, StatusCode> {
    let response = send(
        GITHUB
            .get("https://api.github.com/user/repos")
            .query(&[("sort", "pushed")])
            .query(&[("per_page", 100), ("page", page)]),
        token,
    )
    .await?;
    let next_page = if has_next_page(&response) {
        page.checked_add(1)
    } else {
        None
    };
    let repositories: Vec<Repository> = decode(response).await?;
    Ok(GithubWorkflowRepositories {
        repositories: repositories
            .into_iter()
            .map(|repo| repo.full_name)
            .collect(),
        next_page,
    })
}

fn has_next_page(response: &Response) -> bool {
    response.headers().get_all(header::LINK).iter().any(|link| {
        link.to_str()
            .is_ok_and(|value| value.contains("; rel=\"next\""))
    })
}

async fn decode<T: DeserializeOwned>(response: Response) -> Result<T, StatusCode> {
    response.json().await.map_err(|_| {
        tracing::warn!("could not decode GitHub API response");
        StatusCode::BAD_GATEWAY
    })
}

async fn send(request: reqwest::RequestBuilder, token: &str) -> Result<Response, StatusCode> {
    let response = request
        .header(header::ACCEPT, "application/vnd.github+json")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|error| {
            tracing::warn!(timeout = error.is_timeout(), "GitHub API request failed");
            StatusCode::BAD_GATEWAY
        })?;

    let status = response.status();
    let rate_limited = response.headers().contains_key(header::RETRY_AFTER)
        || response
            .headers()
            .get("x-ratelimit-remaining")
            .is_some_and(|value| value == "0");
    match status {
        StatusCode::OK => Ok(response),
        StatusCode::UNAUTHORIZED => Err(StatusCode::PRECONDITION_REQUIRED),
        StatusCode::FORBIDDEN if rate_limited => Err(StatusCode::TOO_MANY_REQUESTS),
        StatusCode::FORBIDDEN | StatusCode::NOT_FOUND => Err(StatusCode::FORBIDDEN),
        StatusCode::TOO_MANY_REQUESTS => Err(StatusCode::TOO_MANY_REQUESTS),
        status => {
            tracing::warn!(status = status.as_u16(), "GitHub API returned an error");
            Err(StatusCode::BAD_GATEWAY)
        }
    }
}
