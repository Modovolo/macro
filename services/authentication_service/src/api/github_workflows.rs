use axum::{
    Json,
    extract::{Query, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use github_core::{
    models::{GithubAccessToken, GithubError},
    ports::GithubLinkService,
};
use macro_authorization_inbound::{AccountHolderOrInternal, MacroAuthorizationExtractor};
use serde::Deserialize;

use crate::{
    api::context::{ApiContext, AuthorizationService},
    outbound::github_workflows::{
        GithubWorkflowRepositories, GithubWorkflowRuns, fetch_repositories, fetch_runs,
    },
};

#[derive(Deserialize)]
pub(super) struct RepositoryQuery {
    repository: String,
    #[serde(default)]
    active: bool,
}

#[derive(Deserialize)]
pub(super) struct RepositoriesPage {
    page: Option<u32>,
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
    params(
        ("repository" = String, Query, description = "Repository as owner/name"),
        ("active" = Option<bool>, Query, description = "List active runs instead of recent history"),
    ),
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
    if !valid_repository(&query.repository) {
        return private_response(StatusCode::BAD_REQUEST);
    }
    let token = match linked_token(&ctx, &authorization).await {
        Ok(token) => token,
        Err(response) => return private_response(response),
    };
    match fetch_runs(&query.repository, token.as_str(), query.active).await {
        Ok(runs) => private_response(Json(runs)),
        Err(status) => private_response(status),
    }
}

/// Lists repositories explicitly accessible to the current user's linked GitHub account.
#[utoipa::path(
    get,
    path = "/github/repositories",
    operation_id = "list_github_workflow_repositories",
    params(("page" = Option<u32>, Query, description = "GitHub repository page, starting at 1")),
    responses(
        (status = 200, body = GithubWorkflowRepositories),
        (status = 400, description = "Invalid page"),
        (status = 403, description = "GitHub refused repository access"),
        (status = 404, description = "GitHub account not linked"),
        (status = 428, description = "GitHub account must be reconnected"),
        (status = 429, description = "GitHub rate limit reached"),
        (status = 500, description = "Error reading the GitHub link"),
        (status = 502, description = "GitHub repository request failed"),
        (status = 503, description = "GitHub is temporarily unavailable"),
    ),
)]
#[tracing::instrument(skip_all)]
pub(super) async fn repositories(
    State(ctx): State<ApiContext>,
    authorization: MacroAuthorizationExtractor<AuthorizationService, AccountHolderOrInternal>,
    Query(query): Query<RepositoriesPage>,
) -> Response {
    let page = query.page.unwrap_or(1);
    if page == 0 {
        return private_response(StatusCode::BAD_REQUEST);
    }
    let token = match linked_token(&ctx, &authorization).await {
        Ok(token) => token,
        Err(response) => return private_response(response),
    };
    match fetch_repositories(token.as_str(), page).await {
        Ok(repositories) => private_response(Json(repositories)),
        Err(status) => private_response(status),
    }
}

fn private_response(response: impl IntoResponse) -> Response {
    ([(header::CACHE_CONTROL, "private, no-store")], response).into_response()
}

async fn linked_token(
    ctx: &ApiContext,
    authorization: &MacroAuthorizationExtractor<AuthorizationService, AccountHolderOrInternal>,
) -> Result<GithubAccessToken, Response> {
    match ctx
        .github_link_service
        .get_user_access_token(&authorization.authorization.user.macro_user_id)
        .await
    {
        Ok(token) => Ok(token),
        Err(GithubError::NoLinkFound) => Err(StatusCode::NOT_FOUND.into_response()),
        Err(GithubError::ReauthenticationRequired) => {
            Err(StatusCode::PRECONDITION_REQUIRED.into_response())
        }
        Err(GithubError::Upstream(error)) => Err(error.into_response()),
        Err(_) => {
            tracing::error!("failed to read linked GitHub account for Pipelines");
            Err(StatusCode::INTERNAL_SERVER_ERROR.into_response())
        }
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
