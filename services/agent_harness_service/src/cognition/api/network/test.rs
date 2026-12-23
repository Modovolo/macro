use super::*;
use axum::{
    body::{Body, to_bytes},
    http::{HeaderMap, Request},
};
use macro_authorization_core::models::{
    InternalIdentityClaims, MacroAuthorizationError, ValidatedCredential,
};
use rootcause::Report;
use serde_json::{Value, json};
use shared_types::user::UserContext;
use tower::ServiceExt;

#[derive(Clone)]
struct TestAuth;

impl MacroAuthorizationService for TestAuth {
    async fn authorize_identity(
        &self,
        jwt: &str,
    ) -> Result<ValidatedCredential, Report<MacroAuthorizationError>> {
        self.authorize(jwt).await.map(ValidatedCredential::session)
    }

    async fn authorize(&self, jwt: &str) -> Result<UserContext, Report<MacroAuthorizationError>> {
        let user_id = match jwt {
            "allowed" => "macro|allowed@example.com",
            "other" => "macro|other@example.com",
            _ => return Err(Report::new(MacroAuthorizationError::InvalidCredentials)),
        };
        Ok(UserContext {
            user_id: user_id.to_owned(),
            fusion_user_id: Default::default(),
            permissions: None,
            organization_id: None,
        })
    }

    async fn authorize_internal(
        &self,
        _: &str,
        _: InternalIdentityClaims,
    ) -> Result<Option<UserContext>, Report<MacroAuthorizationError>> {
        Err(Report::new(MacroAuthorizationError::InvalidCredentials))
    }
}

async fn request(
    service: NetworkService,
    token: &str,
    method: &str,
    uri: &str,
) -> (StatusCode, Value) {
    let app: Router = router(service, MacroAuthorizationState::new(Arc::new(TestAuth)));
    let response = app
        .oneshot(
            Request::builder()
                .method(method)
                .uri(uri)
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let body = to_bytes(response.into_body(), usize::MAX).await.unwrap();
    (status, serde_json::from_slice(&body).unwrap_or(Value::Null))
}

#[tokio::test]
async fn access_is_default_deny_and_requires_config() {
    let service = NetworkService::new(None, None, Some(" macro|allowed@example.com , ")).unwrap();
    for (token, status) in [
        ("invalid", StatusCode::UNAUTHORIZED),
        ("other", StatusCode::FORBIDDEN),
        ("allowed", StatusCode::SERVICE_UNAVAILABLE),
    ] {
        assert_eq!(
            request(service.clone(), token, "GET", "/network/status")
                .await
                .0,
            status
        );
    }
    assert_eq!(
        request(
            NetworkService::default(),
            "allowed",
            "GET",
            "/network/status"
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        request(service, "allowed", "POST", "/network/status")
            .await
            .0,
        StatusCode::METHOD_NOT_ALLOWED
    );
}

#[tokio::test]
async fn fixed_upstream_uses_service_token_and_filters_response() {
    let expected = json!({"agents": [{"id":"a", "last_seen_at":null,"online":true,"device_count":1,"edge_count":1}],
        "devices":[{"agent_id":"a","id":"d","label":"router","ip":"192.0.2.1","device_type":"router","mac":null}],
        "edges":[{"agent_id":"a","source":"d","target":"d","label":null}]});
    let mut upstream_body = expected.clone();
    upstream_body["secret"] = json!("not public");
    upstream_body["devices"][0]["secret"] = json!("not public");
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let recorded = calls.clone();
    let upstream = Router::new().route(
        "/network/status",
        get(move |headers: HeaderMap| {
            let body = upstream_body.clone();
            let recorded = recorded.clone();
            async move {
                recorded.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                assert_eq!(headers[header::AUTHORIZATION], "Bearer service-secret");
                Json(body)
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/ignored", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
    let service = NetworkService::new(
        Some(&url),
        Some("service-secret"),
        Some("macro|allowed@example.com"),
    )
    .unwrap();
    assert_eq!(
        request(service.clone(), "other", "GET", "/network/status")
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 0);
    assert_eq!(
        request(
            service,
            "allowed",
            "GET",
            "/network/status?url=https://example.com"
        )
        .await,
        (StatusCode::OK, expected)
    );
    assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst), 1);
    server.abort();
}

#[tokio::test]
async fn upstream_redirects_and_error_bodies_are_not_forwarded() {
    let upstream = Router::new()
        .route(
            "/network/status",
            get(|| async {
                (
                    StatusCode::FOUND,
                    [(header::LOCATION, "/secret")],
                    "private upstream error",
                )
            }),
        )
        .route(
            "/secret",
            get(|| async { Json(json!({"agents": [], "devices": [], "edges": []})) }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
    let service = NetworkService::new(
        Some(&url),
        Some("service-secret"),
        Some("macro|allowed@example.com"),
    )
    .unwrap();
    assert_eq!(
        request(service, "allowed", "GET", "/network/status").await,
        (
            StatusCode::BAD_GATEWAY,
            json!({"message":"network status is unavailable"})
        )
    );
    server.abort();
}

#[tokio::test]
async fn stalled_upstream_times_out() {
    let upstream = Router::new().route(
        "/network/status",
        get(|| std::future::pending::<StatusCode>()),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let server = tokio::spawn(async move { axum::serve(listener, upstream).await.unwrap() });
    let service = NetworkService::new(
        Some(&url),
        Some("service-secret"),
        Some("macro|allowed@example.com"),
    )
    .unwrap();
    assert_eq!(
        request(service, "allowed", "GET", "/network/status")
            .await
            .0,
        StatusCode::GATEWAY_TIMEOUT
    );
    server.abort();
}
