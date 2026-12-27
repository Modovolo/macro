//! Account-private workflow records. A timer can queue a review, never dispatch an agent.
use super::context::{ApiContext, DcsAuthorizationService};
use ai_toolset::{RequestContext, ToolSet as _};
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
};
use connectors_core::models::{ConnectorKey, ServerUrl, Sought, custom_server_key};
use connectors_core::service::McpConnectionsService;
use macro_authorization_inbound::{MacroAuthorizationExtractor, UserOnly, is_program_run};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::PgPool;

type Caller = MacroAuthorizationExtractor<DcsAuthorizationService, UserOnly>;

fn owner(user: &Caller, headers: &HeaderMap) -> Result<String, StatusCode> {
    if is_program_run(user.authorization.attribution(), headers) {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok(user.authorization.macro_user_id.to_string())
}

// The caller chooses a service, never a URL, tool name or arguments.
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub(super) enum Service {
    Partfinder,
    Fleet,
}

impl Service {
    fn server(self, ctx: &ApiContext) -> Option<ServerUrl> {
        let server = match self {
            Self::Fleet => ctx.config.fleet_server().ok()??,
            Self::Partfinder => ServerUrl::parse(ctx.config.partfinder_mcp_url.value()?).ok()?,
        };
        let url = url::Url::parse(server.as_str()).ok()?;
        (url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none())
        .then_some(server)
    }

    fn probe(self) -> (&'static str, &'static str) {
        match self {
            Self::Fleet => ("__list_printers", "printers"),
            Self::Partfinder => ("__list_orders", "orders"),
        }
    }

    fn valid(self, value: Value) -> bool {
        let decoded = match value {
            Value::String(text) => serde_json::from_str(&text).unwrap_or(Value::Null),
            value => value,
        };
        decoded.get(self.probe().1).is_some_and(Value::is_array)
    }
}

pub(super) async fn directory(
    State(ctx): State<ApiContext>,
    user: Caller,
    headers: HeaderMap,
) -> Result<Json<Value>, StatusCode> {
    owner(&user, &headers)?;
    let services: Vec<_> = [Service::Partfinder, Service::Fleet]
        .into_iter()
        .filter_map(|service| {
            let server = service.server(&ctx)?;
            Some(serde_json::json!({
                "id": service,
                "url": server.as_str(),
                "slug": format!("custom_mcp_{}", custom_server_key(server.as_str())),
            }))
        })
        .collect();
    Ok(Json(Value::Array(services)))
}

pub(super) async fn verify(
    State(ctx): State<ApiContext>,
    user: Caller,
    headers: HeaderMap,
    Json(service): Json<Service>,
) -> Result<Json<Value>, StatusCode> {
    owner(&user, &headers)?;
    let caller = user.authorization.macro_user_id.clone();
    let server = service.server(&ctx).ok_or(StatusCode::NOT_FOUND)?;
    let key = ConnectorKey::Server(server.clone());
    let (suffix, _) = service.probe();
    tokio::time::timeout(std::time::Duration::from_secs(20), async {
        let connections = ctx
            .connectors
            .connections_to(&caller, Sought::Servers)
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        let handle = connections
            .handles()
            .find(|h| h.key() == &key)
            .ok_or(StatusCode::FORBIDDEN)?;
        let tools = ctx.connectors.toolset(std::slice::from_ref(handle)).await;
        let name = tools
            .catalog()
            .into_iter()
            .map(|tool| tool.name)
            .find(|name| name.ends_with(suffix))
            .ok_or(StatusCode::BAD_GATEWAY)?;
        let value = tools
            .try_tool_call(
                (),
                RequestContext::new(caller).with_genai_telemetry(false),
                &name,
                &serde_json::json!({}),
            )
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?
            .map_err(|_| StatusCode::FORBIDDEN)?;
        if !service.valid(value) {
            return Err(StatusCode::BAD_GATEWAY);
        }
        // Never send the user's orders, printer inventory or MCP errors to the UI.
        Ok(Json(
            serde_json::json!({"verified": true, "url": server.as_str()}),
        ))
    })
    .await
    .map_err(|_| StatusCode::GATEWAY_TIMEOUT)?
}

#[derive(Serialize, Deserialize, Default)]
pub(super) struct Workspace {
    owner: String,
    revision: i64,
    threads: Vec<Value>,
    templates: Vec<Value>,
}

#[derive(Deserialize)]
pub(super) struct ReadVersion {
    since: Option<i64>,
}

pub(super) async fn load(
    Query(version): Query<ReadVersion>,
    State(ctx): State<ApiContext>,
    user: Caller,
    headers: HeaderMap,
) -> Result<(HeaderMap, Json<Workspace>), StatusCode> {
    let id = owner(&user, &headers)?;
    // Idle clients receive the revision without downloading private transcripts again.
    let record = sqlx::query_as::<
        _,
        (
            i64,
            sqlx::types::Json<Vec<Value>>,
            sqlx::types::Json<Vec<Value>>,
        ),
    >(
        "SELECT revision, CASE WHEN revision=$2 THEN '[]'::jsonb ELSE threads END,
                CASE WHEN revision=$2 THEN '[]'::jsonb ELSE templates END
         FROM orchestration_workspaces WHERE user_id=$1",
    )
    .bind(&id)
    .bind(version.since)
    .fetch_optional(&ctx.db)
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let mut response = HeaderMap::new();
    response.insert(
        "cache-control",
        axum::http::HeaderValue::from_static("private, no-store"),
    );
    Ok((
        response,
        Json(
            record
                .map(|(revision, threads, templates)| Workspace {
                    owner: id.clone(),
                    revision,
                    threads: threads.0,
                    templates: templates.0,
                })
                .unwrap_or_else(|| Workspace {
                    owner: id,
                    ..Default::default()
                }),
        ),
    ))
}

pub(super) async fn save(
    State(ctx): State<ApiContext>,
    user: Caller,
    headers: HeaderMap,
    Json(input): Json<Workspace>,
) -> Result<Json<serde_json::Value>, StatusCode> {
    let id = owner(&user, &headers)?;
    store(&ctx.db, &id, input).await
}

async fn store(
    pool: &PgPool,
    id: &str,
    input: Workspace,
) -> Result<Json<serde_json::Value>, StatusCode> {
    if input.owner != id {
        return Err(StatusCode::FORBIDDEN);
    }
    if input.templates.len() > 100 || input.threads.len() > 500 || input.revision < 0 {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut due = None;
    for template in &input.templates {
        if let Some(time) = template.get("due") {
            let at = time
                .as_i64()
                .filter(|n| (1..=8640000000000000).contains(n))
                .ok_or(StatusCode::BAD_REQUEST)?;
            if template.get("pending").is_none() {
                due = Some(due.map_or(at, |prev: i64| prev.min(at)));
            }
        }
    }
    // A stale tab must never recreate deleted conversations or dispatch a second copy.
    let statement = if input.revision == 0 {
        "INSERT INTO orchestration_workspaces(user_id,threads,templates,next_due,revision) VALUES($1,$2,$3,$4,$5+1::bigint) ON CONFLICT DO NOTHING RETURNING revision"
    } else {
        "UPDATE orchestration_workspaces SET threads=$2, templates=$3, next_due=$4, revision=revision+1 WHERE user_id=$1 AND revision=$5 RETURNING revision"
    };
    sqlx::query_scalar::<_, i64>(statement)
        .bind(id)
        .bind(sqlx::types::Json(input.threads))
        .bind(sqlx::types::Json(input.templates))
        .bind(due)
        .bind(input.revision)
        .fetch_optional(pool)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .map(|revision| Json(serde_json::json!({"revision":revision})))
        .ok_or(StatusCode::CONFLICT)
}

// Each template has at most one outstanding occurrence. Multiple replicas can drain
// the due index concurrently. Notifications survive downtime and closed browsers.
const TICK: &str = r#"
WITH due AS (
 SELECT user_id, templates FROM orchestration_workspaces WHERE next_due <= $1
 ORDER BY next_due LIMIT 50 FOR UPDATE SKIP LOCKED
), revised AS (
 SELECT user_id, jsonb_agg(CASE WHEN (t->>'due')::bigint <= $1 AND NOT t ? 'pending'
   THEN t || jsonb_build_object('pending', $1::bigint) ELSE t END ORDER BY n) AS templates,
   min((t->>'due')::bigint) FILTER (WHERE (t->>'due')::bigint > $1 AND NOT t ? 'pending') AS next_due
 FROM due CROSS JOIN LATERAL jsonb_array_elements(templates) WITH ORDINALITY AS item(t,n)
 GROUP BY user_id
)
UPDATE orchestration_workspaces w SET revision=w.revision+1, templates=r.templates, next_due=r.next_due
FROM revised r WHERE w.user_id=r.user_id
"#;

pub(super) fn start_clock(pool: PgPool) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(15));
        loop {
            interval.tick().await;
            if pool.is_closed() {
                break;
            }
            if sqlx::query(TICK)
                .bind(chrono::Utc::now().timestamp_millis())
                .execute(&pool)
                .await
                .is_err()
            {
                tracing::warn!("workflow schedule refresh failed");
            }
        }
    });
}

#[cfg(test)]
mod test;
