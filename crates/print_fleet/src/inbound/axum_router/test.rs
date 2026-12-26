use super::*;
use axum::body::{Body, to_bytes};
use axum::http::Request;
use macro_authorization_core::models::{
    InternalIdentityClaims, MacroAuthorizationError, ValidatedCredential,
};
use macro_authorization_inbound::CODE_EXECUTION_HEADER;
use model_user::UserContext;
use rootcause::Report;
use serde_json::{Value, json};
use std::sync::Mutex;
use tower::ServiceExt as _;

/// Signs every token but `invalid` in as one person.
#[derive(Clone)]
struct OnePerson;

impl MacroAuthorizationService for OnePerson {
    async fn authorize_identity(
        &self,
        jwt: &str,
    ) -> Result<ValidatedCredential, Report<MacroAuthorizationError>> {
        self.authorize(jwt).await.map(ValidatedCredential::session)
    }

    async fn authorize(&self, jwt: &str) -> Result<UserContext, Report<MacroAuthorizationError>> {
        if jwt == "invalid" {
            return Err(Report::new(MacroAuthorizationError::InvalidCredentials));
        }
        Ok(UserContext {
            user_id: "macro|owner@example.com".to_owned(),
            fusion_user_id: Default::default(),
            permissions: None,
            organization_id: None,
        })
    }

    async fn authorize_internal(
        &self,
        _key: &str,
        _claims: InternalIdentityClaims,
    ) -> Result<Option<UserContext>, Report<MacroAuthorizationError>> {
        Err(Report::new(MacroAuthorizationError::InvalidCredentials))
    }
}

/// Records what was asked of it and refuses every job.
#[derive(Clone, Default)]
struct RefusingFleet(Arc<Mutex<Vec<String>>>);

impl RefusingFleet {
    fn refuse(&self, asked: String) -> Result<PrintJob, FleetError> {
        self.0.lock().unwrap().push(asked);
        Err(FleetError::Refused("this one is planning".to_owned()))
    }
}

impl PrintFleet for RefusingFleet {
    async fn overview(&self, _user: &MacroUserIdStr<'static>) -> Result<FleetOverview, FleetError> {
        Err(FleetError::Unavailable(
            rootcause::report!("https://fleet.example.com said no").into_dynamic(),
        ))
    }

    async fn parts(
        &self,
        _: &MacroUserIdStr<'static>,
        project: &str,
        entry: &str,
        offset: u32,
    ) -> Result<GeneratedParts, FleetError> {
        self.0
            .lock()
            .unwrap()
            .push(format!("{project}/{entry}/{offset}"));
        Ok(GeneratedParts {
            parts: vec![],
            more: false,
        })
    }

    async fn plan(
        &self,
        user: &MacroUserIdStr<'static>,
        question: &str,
    ) -> Result<crate::domain::models::PlanningResult, FleetError> {
        assert_eq!(user.to_string(), "macro|owner@example.com");
        Ok(crate::domain::models::PlanningResult {
            advice: question.to_owned(),
            ..Default::default()
        })
    }

    async fn review_part(
        &self,
        _: &MacroUserIdStr<'static>,
        _: &str,
        _: &str,
    ) -> Result<String, FleetError> {
        Ok("reviewed".to_owned())
    }

    async fn part_file(
        &self,
        _: &MacroUserIdStr<'static>,
        _: &str,
    ) -> Result<GeneratedPartFile, FleetError> {
        Err(FleetError::NotConnected)
    }

    async fn job(
        &self,
        _user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> Result<PrintJob, FleetError> {
        self.refuse(format!("job {}", job.as_str()))
    }

    async fn send(
        &self,
        _user: &MacroUserIdStr<'static>,
        job: &JobId,
        printer_id: &str,
    ) -> Result<PrintJob, FleetError> {
        self.refuse(format!("send {} {printer_id}", job.as_str()))
    }

    async fn start(
        &self,
        _user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> Result<PrintJob, FleetError> {
        self.refuse(format!("start {}", job.as_str()))
    }

    async fn cancel(
        &self,
        _user: &MacroUserIdStr<'static>,
        job: &JobId,
    ) -> Result<PrintJob, FleetError> {
        self.refuse(format!("cancel {}", job.as_str()))
    }
}

async fn send(
    fleet: &RefusingFleet,
    method: &str,
    uri: &str,
    token: &str,
    from_program: bool,
) -> (StatusCode, Value) {
    let authorization = MacroAuthorizationState::new(Arc::new(OnePerson));
    let router: Router = fleet_router(FleetRouterState::new(fleet.clone(), authorization));
    let mut request = Request::builder()
        .method(method)
        .uri(uri)
        .header("authorization", format!("Bearer {token}"))
        .header("content-type", "application/json");
    if from_program {
        request = request.header(CODE_EXECUTION_HEADER, "1");
    }
    let body = Body::from(
        if uri.ends_with("/review") || uri == "/orchestration/plan" {
            json!({"question":"fit?"})
        } else {
            json!({ "printer_id": "p1" })
        }
        .to_string(),
    );
    let response = router.oneshot(request.body(body).unwrap()).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), usize::MAX).await.unwrap();

    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn a_program_can_read_but_never_send_start_or_cancel() {
    let fleet = RefusingFleet::default();

    let (read, _) = send(&fleet, "GET", "/fleet/jobs/a1", "owner", true).await;
    assert_eq!(read, StatusCode::CONFLICT);
    for action in ["send", "start", "cancel"] {
        let uri = format!("/fleet/jobs/a1/{action}");
        let (status, _) = send(&fleet, "POST", &uri, "owner", true).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{action}");
    }

    assert_eq!(*fleet.0.lock().unwrap(), ["job a1"]);
}

#[tokio::test]
async fn nobody_acts_without_signing_in() {
    let fleet = RefusingFleet::default();

    for (method, uri) in [("GET", "/fleet"), ("POST", "/fleet/jobs/a1/start")] {
        let (status, _) = send(&fleet, method, uri, "invalid", false).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{uri}");
    }

    assert!(fleet.0.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_persons_actions_reach_the_fleet_and_its_reason_reaches_them() {
    let fleet = RefusingFleet::default();

    let (status, body) = send(&fleet, "POST", "/fleet/jobs/a1/send", "owner", false).await;
    send(&fleet, "POST", "/fleet/jobs/a1/start", "owner", false).await;
    send(&fleet, "POST", "/fleet/jobs/a1/cancel", "owner", false).await;

    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body, json!({ "message": "this one is planning" }));
    assert_eq!(
        *fleet.0.lock().unwrap(),
        ["send a1 p1", "start a1", "cancel a1"]
    );
}

#[tokio::test]
async fn an_id_the_fleet_never_makes_is_not_sent_to_it() {
    let fleet = RefusingFleet::default();

    let (status, _) = send(&fleet, "GET", "/fleet/jobs/..%2Fa1", "owner", false).await;

    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(fleet.0.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_unreachable_fleet_keeps_its_details_out_of_the_answer() {
    let fleet = RefusingFleet::default();

    let (status, body) = send(&fleet, "GET", "/fleet", "owner", false).await;

    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert_eq!(body, json!({ "message": "the fleet could not be reached" }));
}

#[tokio::test]
async fn parts_are_scoped_and_downloads_require_a_person() {
    let fleet = RefusingFleet::default();
    let path = "/fleet/parts/sample/fixture/50";
    assert_eq!(
        send(&fleet, "GET", path, "invalid", false).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&fleet, "GET", path, "owner", false).await.0,
        StatusCode::OK
    );
    assert_eq!(
        send(&fleet, "GET", "/fleet/parts/part_abc", "owner", true)
            .await
            .0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(*fleet.0.lock().unwrap(), ["sample/fixture/50"]);
}

#[tokio::test]
async fn only_a_person_can_review_a_saved_handle() {
    let fleet = RefusingFleet::default();
    let url = format!("/fleet/parts/part_{}/review", "a".repeat(64));
    assert_eq!(
        send(&fleet, "POST", &url, "owner", true).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        send(&fleet, "POST", &url, "invalid", false).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&fleet, "POST", "/fleet/parts/temp/review", "owner", false)
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        send(&fleet, "POST", &url, "owner", false).await.1["advice"],
        "reviewed"
    );
}

#[tokio::test]
async fn planning_requires_a_person_and_never_executes_fleet_operations() {
    let fleet = RefusingFleet::default();
    let path = "/orchestration/plan";
    assert_eq!(
        send(&fleet, "POST", path, "owner", true).await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        send(&fleet, "POST", path, "invalid", false).await.0,
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        send(&fleet, "POST", path, "owner", false).await.1["advice"],
        "fit?"
    );
    assert!(fleet.0.lock().unwrap().is_empty());
}

#[tokio::test]
async fn harness_controls_reject_programs_and_unconfigured_people() {
    let fleet = RefusingFleet::default();
    let path = "/orchestration/harness";
    for (user, program, expected) in [
        ("owner", true, StatusCode::FORBIDDEN),
        ("invalid", false, StatusCode::UNAUTHORIZED),
        ("owner", false, StatusCode::CONFLICT),
    ] {
        assert_eq!(send(&fleet, "POST", path, user, program).await.0, expected);
    }
    assert!(fleet.0.lock().unwrap().is_empty());
}
