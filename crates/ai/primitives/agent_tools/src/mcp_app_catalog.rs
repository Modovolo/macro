//! The connector catalog consulted when an agent pins apps.

use {bots_core::ports::BotError, bots_core::ports::McpAppCatalog};
use {connectors_core::models::ConnectorId, connectors_core::service::ConnectionManagementService};

/// Confirms the apps an agent pins against the connectors catalog.
///
/// Without connectors on this host every slug is refused: an unverified app
/// is not stored.
#[derive(Clone)]
pub struct ConnectorsAppCatalog<S> {
    connectors: Option<S>,
    custom: Vec<String>,
}

impl<S> ConnectorsAppCatalog<S> {
    /// Ask `connectors`; `None` where this host has none.
    pub fn new(connectors: Option<S>) -> Self {
        Self {
            connectors,
            custom: Vec::new(),
        }
    }

    /// Permit only deployment-configured addresses as custom agent scopes.
    pub fn with_servers(mut self, urls: &[Option<&str>]) -> Self {
        use connectors_core::models::{ServerUrl, custom_server_key};
        for url in urls.iter().flatten() {
            if let Ok(server) = ServerUrl::parse(url) {
                self.custom.push(custom_server_key(server.as_str()));
            }
        }
        self
    }
}

impl<S> std::fmt::Debug for ConnectorsAppCatalog<S> {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("ConnectorsAppCatalog")
            .field("configured", &self.connectors.is_some())
            .finish()
    }
}

impl<S: ConnectionManagementService> McpAppCatalog for ConnectorsAppCatalog<S> {
    async fn is_connectable_app(&self, slug: &str) -> Result<bool, BotError> {
        let Ok(app) = ConnectorId::parse(slug) else {
            return Ok(false);
        };
        let Some(connectors) = &self.connectors else {
            return Err(BotError::Unavailable(format!(
                "cannot verify MCP app {slug}: connectors are not configured"
            )));
        };
        if let Some(key) = slug.strip_prefix("custom_mcp_") {
            return Ok(self.custom.iter().any(|configured| configured == key));
        }
        connectors.connectable(&app).await.map_err(|error| {
            tracing::warn!(%slug, error = ?error, "MCP app lookup failed");
            BotError::Unavailable(format!("could not verify MCP app {slug}"))
        })
    }
}

#[cfg(test)]
mod test;
