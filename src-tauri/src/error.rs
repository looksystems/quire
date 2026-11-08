//! The error a command reports to the app.
//!
//! The app shows it to people as it is, so every message is worded for them
//! ("“Notes.md” already exists."). Errors from the standard library and crates convert
//! with `?` and keep their own wording; our own messages are plain strings:
//! `return Err("A folder can’t be moved into itself.".into())`.

use serde::{Serialize, Serializer};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// A message of our own.
    #[error("{0}")]
    Message(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
    #[error(transparent)]
    Opener(#[from] tauri_plugin_opener::Error),
    #[error(transparent)]
    Http(#[from] ureq::Error),
    #[error(transparent)]
    Url(#[from] url::ParseError),
    #[error(transparent)]
    Base64(#[from] base64::DecodeError),
    #[error(transparent)]
    Watch(#[from] notify_debouncer_mini::notify::Error),
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

impl From<String> for Error {
    fn from(message: String) -> Self {
        Error::Message(message)
    }
}

impl From<&str> for Error {
    fn from(message: &str) -> Self {
        Error::Message(message.to_owned())
    }
}

/// Crosses to the app as its message: the app shows errors as text.
impl Serialize for Error {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        s.serialize_str(&self.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crosses_to_the_app_as_its_message() {
        let ours: Error = "“Notes.md” already exists.".into();
        assert_eq!(serde_json::to_string(&ours).unwrap(), r#""“Notes.md” already exists.""#);
        let io: Error = std::io::Error::new(std::io::ErrorKind::NotFound, "No such file").into();
        assert_eq!(serde_json::to_string(&io).unwrap(), r#""No such file""#);
    }
}
