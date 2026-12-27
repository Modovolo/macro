use super::*;
use connectors_outbound::fake::FakeConnectors;

fn catalog(
    fake: &FakeConnectors,
) -> ConnectorsAppCatalog<connectors_outbound::composition::Connectors> {
    ConnectorsAppCatalog::new(Some(fake.build()))
}

#[tokio::test]
async fn a_catalog_app_can_be_pinned_and_an_unknown_one_cannot() {
    let catalog = catalog(&FakeConnectors::new().with_catalog_app("linear"));

    assert!(catalog.is_connectable_app("linear").await.unwrap());
    assert!(!catalog.is_connectable_app("not-an-app").await.unwrap());
}

#[tokio::test]
async fn an_overlaid_app_can_be_pinned_without_a_hosted_directory_listing_it() {
    let catalog =
        catalog(&FakeConnectors::new().with_overlay("figma", "https://mcp.figma.com/mcp"));

    assert!(catalog.is_connectable_app("figma").await.unwrap());
}

#[tokio::test]
async fn github_can_be_pinned_through_the_account_link() {
    let catalog = catalog(&FakeConnectors::new());

    assert!(catalog.is_connectable_app("github").await.unwrap());
}

#[tokio::test]
async fn an_alias_pins_the_app_it_names() {
    let catalog = catalog(&FakeConnectors::new().with_catalog_app("slack"));

    assert!(catalog.is_connectable_app("slack_v2").await.unwrap());
}

#[tokio::test]
async fn a_malformed_slug_is_not_an_app() {
    let catalog = catalog(&FakeConnectors::new().with_catalog_app("linear"));

    assert!(!catalog.is_connectable_app("Linear!").await.unwrap());
}

#[tokio::test]
async fn a_host_without_connectors_refuses_every_slug() {
    let catalog = ConnectorsAppCatalog::<connectors_outbound::composition::Connectors>::new(None);

    let error = catalog
        .is_connectable_app("linear")
        .await
        .expect_err("nothing to verify against");
    assert!(matches!(error, BotError::Unavailable(message) if message.contains("not configured")));
}

#[tokio::test]
async fn only_configured_custom_servers_can_be_pinned() {
    let url = "https://example.com/mcp";
    let slug = format!(
        "custom_mcp_{}",
        connectors_core::models::custom_server_key(url)
    );
    let apps = catalog(&FakeConnectors::new());
    assert!(!apps.is_connectable_app(&slug).await.unwrap());
    let configured = apps.with_servers(&[None, Some(url)]);
    assert!(configured.is_connectable_app(&slug).await.unwrap());
    assert!(
        !configured
            .is_connectable_app("custom_mcp_other")
            .await
            .unwrap()
    );
}
