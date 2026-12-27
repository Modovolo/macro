use super::{TICK, Workspace, store};
use axum::http::StatusCode;
use serde_json::{Value, json};

#[sqlx::test(migrations = false)]
async fn scheduled_reviews_are_private_and_idempotent(
    pool: sqlx::PgPool,
) -> Result<(), sqlx::Error> {
    sqlx::raw_sql(
        r#"CREATE TABLE "User"(id TEXT PRIMARY KEY); INSERT INTO "User" VALUES ('a'),('b');"#,
    )
    .execute(&pool)
    .await?;
    let mut tx = pool.begin().await?;
    sqlx::raw_sql(include_str!(concat!(env!("CARGO_MANIFEST_DIR"),"/../../crates/macro_db/macro_db_client/migrations/20261224180100_orchestration_workspaces.sql"))).execute(&mut *tx).await?;
    tx.commit().await?;
    let draft = |revision| Workspace {
        owner: "a".into(),
        revision,
        threads: vec![],
        templates: vec![json!({"due":12}), json!({"due":41}), json!({})],
    };
    assert_eq!(
        store(&pool, "b", draft(0)).await.unwrap_err(),
        StatusCode::FORBIDDEN
    );
    let result = store(&pool, "a", draft(0)).await.expect("first save");
    assert_eq!(result.0["revision"], 1);
    assert_eq!(
        store(&pool, "a", draft(0)).await.unwrap_err(),
        StatusCode::CONFLICT
    );
    for expected in [1, 0] {
        assert_eq!(
            sqlx::query(TICK)
                .bind(30_i64)
                .execute(&pool)
                .await?
                .rows_affected(),
            expected
        );
    }
    let (next, templates): (i64, Value) =
        sqlx::query_as("SELECT next_due,templates FROM orchestration_workspaces WHERE user_id='a'")
            .fetch_one(&pool)
            .await?;
    assert_eq!(next, 41);
    assert_eq!(templates[0]["pending"], 30);
    assert!(templates[1].get("pending").is_none());
    assert_eq!(
        store(&pool, "a", draft(1)).await.unwrap_err(),
        StatusCode::CONFLICT
    );
    assert!(store(&pool, "a", draft(2)).await.is_ok());
    Ok(())
}

#[test]
fn verification_accepts_empty_results_but_not_tool_errors_or_wrong_payloads() {
    use super::Service;
    assert!(Service::Partfinder.valid(json!({"orders": []})));
    assert!(Service::Fleet.valid(json!(r#"{"printers":[]}"#)));
    assert!(!Service::Fleet.valid(json!({"orders": []})));
    assert!(!Service::Partfinder.valid(json!({"error": "denied"})));
    assert!(!Service::Partfinder.valid(json!("expired")));
}
