use axum::{
    Json,
    extract::{Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use github::domain::{models::GithubError, ports::GithubLinkService};
use macro_authorization::{AccountHolderOrInternal, MacroAuthorizationExtractor};
use serde::Deserialize;

use crate::{
    api::context::{ApiContext, AuthorizationService},
    outbound::github_workflows::{GithubWorkflowRuns, fetch_runs},
};

#[derive(Deserialize)]
pub(super) struct RepositoryQuery {
    repository: String,
}

fn valid_repository(repository: &str) -> bool {
    let Some((owner, name)) = repository.split_once('/') else {
        return false;
    };

    !owner.is_empty()
        && owner.len() <= 39
        && owner
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        && !name.is_empty()
        && name.len() <= 100
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
}

/// Lists the latest workflow runs that the current user's GitHub account can read.
#[utoipa::path(
    get,
    path = "/github/workflow-runs",
    operation_id = "list_github_workflow_runs",
    params(("repository" = String, Query, description = "Repository as owner/name")),
    responses(
        (status = 200, body = GithubWorkflowRuns),
        (status = 400, description = "Invalid repository name"),
        (status = 403, description = "The repository is not accessible to the linked account"),
        (status = 404, description = "GitHub account not linked"),
        (status = 428, description = "GitHub account must be reconnected"),
        (status = 429, description = "GitHub rate limit reached"),
        (status = 500, description = "Error reading the GitHub link"),
        (status = 502, description = "GitHub Actions request failed"),
        (status = 503, description = "GitHub is temporarily unavailable"),
    ),
)]
#[tracing::instrument(skip_all)]
pub(super) async fn list(
    State(ctx): State<ApiContext>,
    authorization: MacroAuthorizationExtractor<AuthorizationService, AccountHolderOrInternal>,
    Query(query): Query<RepositoryQuery>,
) -> Response {
    let response = list_for_user(ctx, authorization, query).await;
    ([(header::CACHE_CONTROL, "private, no-store")], response).into_response()
}

async fn list_for_user(
    ctx: ApiContext,
    authorization: MacroAuthorizationExtractor<AuthorizationService, AccountHolderOrInternal>,
    query: RepositoryQuery,
) -> Response {
    if !valid_repository(&query.repository) {
        return StatusCode::BAD_REQUEST.into_response();
    }

    let token = match ctx
        .github_link_service
        .get_user_access_token(&authorization.authorization.user.macro_user_id)
        .await
    {
        Ok(token) => token,
        Err(GithubError::NoLinkFound) => return StatusCode::NOT_FOUND.into_response(),
        Err(GithubError::ReauthenticationRequired) => {
            return StatusCode::PRECONDITION_REQUIRED.into_response();
        }
        Err(GithubError::Upstream(error)) => return error.into_response(),
        Err(_) => {
            tracing::error!("failed to read linked GitHub account for workflow runs");
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };

    match fetch_runs(&query.repository, token.as_str()).await {
        Ok(runs) => Json(runs).into_response(),
        Err(status) => status.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::valid_repository;

    #[test]
    fn repository_cannot_change_the_github_api_path() {
        assert!(valid_repository("my-org/repo_1.2"));
        for invalid in [
            "org/",
            "/repo",
            "org/..",
            "org/%2F",
            "org/a?b",
            "org/a/b",
            "https://github.com/a/b",
        ] {
            assert!(!valid_repository(invalid), "{invalid}");
        }
    }
}
