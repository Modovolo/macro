use super::*;
use crate::domain::models::PrintJobStage;
use connectors::fake::{FakeConnection, FakeConnectors};
use macro_user_id::cowlike::CowLike as _;

const FLEET: &str = "https://fleet.example.com/api/mcp";
const TOOLS: [&str; 2] = ["list_printers", "list_print_jobs"];

fn user() -> MacroUserIdStr<'static> {
    MacroUserIdStr::parse_from_str("macro|owner@example.com")
        .unwrap()
        .into_owned()
}

async fn overview(connection: FakeConnection) -> Result<FleetOverview, FleetError> {
    let connections = FakeConnectors::new()
        .with_connection(&user(), connection)
        .build();
    let server = ServerUrl::parse(FLEET).unwrap();

    McpPrintFleet::new(connections, Some(server))
        .overview(&user())
        .await
}

#[tokio::test]
async fn a_deployment_without_a_fleet_says_so() {
    let fleet = McpPrintFleet::new(FakeConnectors::new().build(), None);

    let overview = fleet.overview(&user()).await.unwrap();

    assert_eq!(overview, FleetOverview::NotConfigured);
}

#[tokio::test]
async fn only_the_configured_server_counts_as_the_fleet() {
    let another = FakeConnection::server("https://other.example.com/mcp").with_tools(&TOOLS);

    assert_eq!(
        overview(another).await.unwrap(),
        FleetOverview::NotConnected {
            server_url: FLEET.to_owned()
        }
    );
}

#[tokio::test]
async fn a_lapsed_sign_in_is_not_reported_as_never_connected() {
    let lapsed = FakeConnection::server(FLEET)
        .with_tools(&TOOLS)
        .needs_reauth();

    assert_eq!(overview(lapsed).await.unwrap(), FleetOverview::NeedsSignIn);
}

#[tokio::test]
async fn an_unanswering_or_unreadable_fleet_is_unavailable() {
    let silent = FakeConnection::server(FLEET);
    // The fake server answers `<server>:<tool>`, which is not JSON.
    let unreadable = FakeConnection::server(FLEET).with_tools(&TOOLS);

    assert!(matches!(
        overview(silent).await,
        Err(FleetError::Unavailable(_))
    ));
    assert!(matches!(
        overview(unreadable).await,
        Err(FleetError::Unavailable(_))
    ));
}

#[tokio::test]
async fn an_action_without_a_connection_is_refused() {
    let connections = FakeConnectors::new().build();
    let fleet = McpPrintFleet::new(connections, Some(ServerUrl::parse(FLEET).unwrap()));

    let started = fleet.start(&user(), &JobId::parse("a1").unwrap()).await;

    assert!(matches!(started, Err(FleetError::NotConnected)));
}

#[test]
fn a_sliced_job_is_read_from_the_fleets_text_answer() {
    let answer = json!({
        "id": "a1",
        "name": "bracket",
        "stage": "sliced",
        "error": null,
        "request": { "material": "petg", "quality": "fine", "engine": "preflight" },
        "geometry": { "triangles": 12, "size_mm": [30.1, 30.1, 9.0], "volume_mm3": 3315.76 },
        "plan": {
            "orientation": "z_up",
            "changed": { "layer_height": 0.2, "infill_pattern": "gyroid" },
            "engine_settings": { "external_perimeters_first": true },
            "rationale": "Flat face down.",
            "warnings": ["Measure the pocket."],
        },
        "slice": {
            "status": "complete",
            "progress": 100,
            "gcode_bytes": 4096,
            "result": { "layer_count": 45, "estimated_time_formatted": "27m 25s" },
        },
        "printer": null,
        "events": [
            { "at": "2026-01-02T03:04:05Z", "stage": "received", "message": "Mesh received" },
            { "at": "2026-01-02T03:04:06Z", "stage": "cooling", "message": "A later stage" },
        ],
        "created_at": "2026-01-02T03:04:05Z",
        "updated_at": "2026-01-02T03:05:05Z",
    });

    let job: PrintJob = decode(Value::String(answer.to_string())).unwrap();

    assert_eq!(job.stage, PrintJobStage::Sliced);
    assert_eq!(job.events[1].stage, PrintJobStage::Unknown);
    let web = serde_json::to_value(&job).unwrap();
    assert_eq!(
        web["plan"]["changed"],
        json!({ "layer_height": "0.2", "infill_pattern": "gyroid" })
    );
    assert_eq!(
        web["plan"]["engine_settings"],
        json!({ "external_perimeters_first": "true" })
    );
    assert_eq!(web["slice"]["result"]["layer_count"], 45);
}

#[test]
fn a_job_that_has_only_arrived_and_an_offline_printer_are_readable() {
    let job: PrintJob = decode(json!({
        "id": "a1",
        "name": "bracket",
        "stage": "received",
        "error": null,
        "request": {},
        "geometry": null,
        "plan": null,
        "slice": null,
        "printer": null,
        "events": [],
        "created_at": "2026-01-02T03:04:05Z",
        "updated_at": "2026-01-02T03:04:05Z",
    }))
    .unwrap();
    let printers: Printers = decode(json!({
        "printers": [
            { "id": "p1", "name": "Bench", "online": false, "state": "offline", "progress": 0 },
            { "id": "p2", "name": "Rack", "online": true, "state": "printing", "progress": 40,
              "filename": "bracket.gcode", "timeRemaining": "1h 5m" },
        ],
    }))
    .unwrap();

    assert_eq!(job.stage, PrintJobStage::Received);
    assert_eq!(printers.printers[0].time_remaining, None);
    assert_eq!(
        printers.printers[1].time_remaining.as_deref(),
        Some("1h 5m")
    );
}
