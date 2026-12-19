// Host builds exercise shared Rust tests without launching an app or using a device.
#![cfg_attr(not(target_os = "android"), allow(dead_code))]

mod ai;
#[cfg(target_os = "android")]
mod android_document_io;
#[cfg(target_os = "android")]
mod android_plugins;
#[cfg(target_os = "android")]
mod app;
mod native_identity;
mod provider_http;
mod provider_secrets;
mod secure_credentials;
mod tts;
mod workflow;

#[cfg(target_os = "android")]
pub use app::run;
