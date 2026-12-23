//! A person's 3D-printer fleet, as the web shows it.
//!
//! The fleet is an MCP server the person connects by URL. Every read and
//! action here goes through that connection, so it reaches exactly the
//! printers and print jobs the person can reach in the fleet itself.
#![deny(missing_docs)]

pub mod domain;
pub mod inbound;
pub mod outbound;
