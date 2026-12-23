//! Allowlisted, read-only access to the central network inventory.

use axum::{
    Json, Router,
    extract::{FromRef, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use macro_authorization_core::ports::MacroAuthorizationService;
use macro_authorization_inbound::{MacroAuthorizationExtractor, MacroAuthorizationState, UserOnly};
use reqwest::{Client, Url, header::HeaderValue};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, sync::Arc, time::Duration};
use utoipa::ToSchema;

#[cfg(test)]
mod test;

#[derive(Deserialize, Serialize, ToSchema)]
pub(crate) struct NetworkStatus {
    agents: Vec<NetworkAgent>,
    devices: Vec<NetworkDevice>,
    edges: Vec<NetworkEdge>,
}

#[derive(Deserialize, Serialize, ToSchema)]
struct NetworkAgent {
    id: String,
    last_seen_at: Option<String>,
    online: bool,
    device_count: u64,
    edge_count: u64,
}

#[derive(Deserialize, Serialize, ToSchema)]
struct NetworkDevice {
    agent_id: String,
    id: String,
    label: Option<String>,
    ip: Option<String>,
    device_type: Option<String>,
    mac: Option<String>,
}

#[derive(Deserialize, Serialize, ToSchema)]
struct NetworkEdge {
    agent_id: String,
    source: String,
    target: String,
    label: Option<String>,
}

#[derive(Clone, Default)]
pub(crate) struct NetworkService {
    upstream: Option<Arc<Upstream>>,
    allowed_users: Arc<HashSet<String>>,
}

struct Upstream {
    client: Client,
    endpoint: Url,
    authorization: HeaderValue,
}

impl NetworkService {
    pub(crate) fn new(
        url: Option<&str>,
        token: Option<&str>,
        allowed_users: Option<&str>,
    ) -> anyhow::Result<Self> {
        let allowed_users: HashSet<String> = allowed_users
            .unwrap_or_default()
            .split(',')
            .map(str::trim)
            .filter(|id| !id.is_empty())
            .map(str::to_owned)
            .collect();
        let upstream = match (url, token) {
            (Some(url), Some(token)) if !url.trim().is_empty() && !token.trim().is_empty() => {
                let mut endpoint =
                    Url::parse(url).map_err(|_| anyhow::anyhow!("invalid NETWORK_TOOL_URL"))?;
                anyhow::ensure!(
                    matches!(endpoint.scheme(), "http" | "https")
                        && endpoint.host().is_some()
                        && endpoint.username().is_empty()
                        && endpoint.password().is_none()
                        && endpoint.query().is_none()
                        && endpoint.fragment().is_none(),
                    "invalid NETWORK_TOOL_URL"
                );
                endpoint.set_path("/network/status");
                let mut authorization = HeaderValue::from_str(&format!("Bearer {token}"))
                    .map_err(|_| anyhow::anyhow!("invalid NETWORK_TOOL_TOKEN"))?;
                authorization.set_sensitive(true);
                let client = Client::builder()
                    .redirect(reqwest::redirect::Policy::none())
                    .timeout(Duration::from_secs(10))
                    .build()?;
                Some(Arc::new(Upstream {
                    client,
                    endpoint,
                    authorization,
                }))
            }
            _ => None,
        };
        Ok(Self {
            upstream,
            allowed_users: Arc::new(allowed_users),
        })
    }

    async fn status(&self, user_id: &str) -> Result<NetworkStatus, NetworkError> {
        if !self.allowed_users.contains(user_id) {
            return Err(NetworkError::Forbidden);
        }
        let upstream = self.upstream.as_ref().ok_or(NetworkError::Disabled)?;
        let response = upstream
            .client
            .get(upstream.endpoint.clone())
            .header(header::AUTHORIZATION, upstream.authorization.clone())
            .send()
            .await
            .map_err(NetworkError::upstream)?;
        if !response.status().is_success() {
            return Err(NetworkError::Unavailable);
        }
        response.json().await.map_err(NetworkError::upstream)
    }
}

#[derive(Debug)]
pub(crate) enum NetworkError {
    Forbidden,
    Disabled,
    Unavailable,
    Timeout,
}

impl NetworkError {
    fn upstream(error: reqwest::Error) -> Self {
        if error.is_timeout() {
            Self::Timeout
        } else {
            Self::Unavailable
        }
    }
}

impl IntoResponse for NetworkError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::Forbidden => (StatusCode::FORBIDDEN, "network status access denied"),
            Self::Disabled => (
                StatusCode::SERVICE_UNAVAILABLE,
                "network status is not configured",
            ),
            Self::Unavailable => (StatusCode::BAD_GATEWAY, "network status is unavailable"),
            Self::Timeout => (
                StatusCode::GATEWAY_TIMEOUT,
                "network status request timed out",
            ),
        };
        (status, Json(serde_json::json!({"message": message}))).into_response()
    }
}

pub(crate) struct NetworkState<Auth> {
    service: NetworkService,
    authorization: MacroAuthorizationState<Auth>,
}

impl<Auth> Clone for NetworkState<Auth> {
    fn clone(&self) -> Self {
        Self {
            service: self.service.clone(),
            authorization: self.authorization.clone(),
        }
    }
}

impl<Auth> FromRef<NetworkState<Auth>> for MacroAuthorizationState<Auth> {
    fn from_ref(state: &NetworkState<Auth>) -> Self {
        state.authorization.clone()
    }
}

pub(crate) fn router<Auth: MacroAuthorizationService, Global: Send + Sync>(
    service: NetworkService,
    authorization: MacroAuthorizationState<Auth>,
) -> Router<Global> {
    Router::new()
        .route("/network/status", get(get_status::<Auth>))
        .with_state(NetworkState {
            service,
            authorization,
        })
}

#[utoipa::path(
    get, path = "/network/status", tag = "network", operation_id = "get_network_status",
    responses(
        (status = 200, body = NetworkStatus),
        (status = 401, description = "Unauthenticated"),
        (status = 403, description = "Network access denied"),
        (status = 502, description = "Upstream unavailable"),
        (status = 503, description = "Network status not configured"),
        (status = 504, description = "Upstream timed out"),
    )
)]
#[tracing::instrument(skip_all)]
pub(crate) async fn get_status<Auth: MacroAuthorizationService>(
    State(state): State<NetworkState<Auth>>,
    user: MacroAuthorizationExtractor<Auth, UserOnly>,
) -> Result<impl IntoResponse, NetworkError> {
    let status = state
        .service
        .status(user.authorization.macro_user_id.as_ref())
        .await?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(status)))
}
