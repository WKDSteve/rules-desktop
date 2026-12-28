//! `POST /api/rules/upload?id=<rule id>`: a file from the page becomes a file of the rule.
//!
//! `kind=video|image|screenshot` puts it into the folder of its kind below `assets/` of the rule set (the engine's
//! `attach` with `kind`); without it the file lies in `assets/` itself. Another word is refused here: the folder is
//! never the page's to name. The rule is not changed: the answer carries the link for its text.
//!
//! Taking the file (its name, its type, its size, the room on the disk, its first bytes, the removal afterwards) is
//! [`appkit_hub::upload`]; what a rule takes is [`TYPES`]. The engine takes the file from the hub's folder (`upload`,
//! `upload_dir`).
//!
//! Only a rule of the held snapshot is attached to, and only one of a rule set that has a class on this device
//! ([`authorize`], as for every write). The engine is asked with a dry run before a byte is taken: a rule that is gone
//! or a name that is taken does not cost the transfer. It never replaces a file (`conflict`), and it takes the upload
//! only from the folder named here, after resolving every link.

use std::sync::Arc;

use appkit_hub::upload::{self, Kind, Room, Types};
use appkit_hub::{error_body, json_response, parse_query, too_many};
use axum::body::Body;
use axum::extract::{RawQuery, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use serde_json::{json, Value};

use crate::answer::{ask, engine_failure, engine_unavailable};
use crate::engine::Calls;
use crate::routes::{no_snapshot, Shared};
use crate::write::authorize;

/// The largest file one upload takes (ASVS 5.0 V5.2.1): a screenshot or a short clip as evidence of a rule fits. Smaller
/// than in tasks-desktop (2 GiB): the engine of the page copies the file within its time limit, there is no engine
/// process of its own for it here.
pub const DEFAULT_UPLOAD_MAX_BYTES: u64 = 256 * 1024 * 1024;
/// The bytes of all uploads that are on disk in the hub's folder right now.
static ROOM: Room = Room::new();

/// What is attached to a rule; the kinds are those the engine has a folder for (`attach` with `kind`). No `md`: the
/// engine reads every Markdown file below a rule set as a document of rules and refuses one. The hub never serves an
/// attached file, so nothing of an `svg` or an `xml` runs in its origin.
const TYPES: Types = Types {
    kinds: &[
        Kind {
            name: "video",
            endings: upload::VIDEOS,
        },
        Kind {
            name: "image",
            endings: upload::IMAGES,
        },
        Kind {
            name: "screenshot",
            endings: upload::SCREENSHOTS,
        },
    ],
    plain: &[upload::DOCUMENTS, upload::IMAGES, upload::VIDEOS],
};

/// The `attach` of an upload; `kind` only when asked.
fn attach_op(id: &str, upload: &str, name: &str, kind: Option<&str>) -> Value {
    let mut op = json!({ "op": "attach", "id": id, "upload": upload, "name": name });
    if let Some(kind) = kind {
        op["kind"] = json!(kind);
    }
    op
}

/// `POST /api/rules/upload?id=<rule id>[&kind=video|image|screenshot]`, the body the file, `X-Upload-Name` its name.
/// The answer is the engine's `rules.result` with one entry (`attached`: the copy inside the rule set and the link).
pub(crate) async fn attach(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let params = match parse_query(query.as_deref(), &["id", "kind"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Ok(kind) = TYPES.kind(params.get("kind").map(String::as_str)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "kind is video, image or screenshot",
        );
    };
    let Some(id) = params.get("id").cloned() else {
        return error_body(StatusCode::BAD_REQUEST, "bad_query", "id names the rule");
    };
    let rt = st.rt();
    let Some(dir) = rt.upload_dir.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "not_available",
            "this hub takes no files",
        );
    };
    let name = match upload::name(&headers, &TYPES, kind) {
        Ok(name) => name,
        Err(response) => return response,
    };
    let size = match upload::size(&headers, rt.upload_max_bytes) {
        Ok(size) => size,
        Err(response) => return response,
    };
    if !st.post_limit.allow() {
        return too_many();
    }
    if !rt.store.has_engine() {
        return engine_unavailable(&rt);
    }
    // What may be written is decided against the snapshot the hub holds, before the engine is asked: an id that is
    // not in it never reaches the engine, and a rule set without a class on this device is shown, not written.
    let cached = match rt.store.current().await {
        Ok(c) => c,
        Err(error) => return engine_failure(error),
    };
    let Some(held) = rt.held(&cached) else {
        return no_snapshot();
    };
    let mut look = json!({ "dry_run": true, "ops": [attach_op(&id, "pending", &name, kind)] });
    if let Err(refusal) = authorize(&rt.policy(), &held, &look) {
        return error_body(refusal.status, refusal.code, &refusal.message);
    }
    look["upload_dir"] = json!(dir.to_string_lossy());
    // Asked before the transfer: a rule that is gone or a name that is taken should not cost the whole file first.
    // Nothing is read in a dry run, so the file need not be there yet.
    let refused = match ask(&rt, Calls::Ops, Some(&look)).await {
        Ok(reply) => {
            let doc = serde_json::from_str::<Value>(&reply.text).ok();
            let good = doc.is_some_and(|d| d["results"][0]["ok"] == Value::Bool(true));
            (!good).then_some(reply.text)
        }
        Err(response) => return response,
    };
    if let Some(text) = refused {
        return json_response(StatusCode::OK, text, None);
    }
    let max = rt.upload_max_bytes;
    let incoming = match upload::receive(&dir, &ROOM, &name, size, max, body).await {
        Ok(incoming) => incoming,
        Err(response) => return response,
    };
    let request = json!({
        "ops": [attach_op(&id, incoming.file_name(), &name, kind)],
        "upload_dir": dir.to_string_lossy(),
    });
    let reply = match ask(&rt, Calls::Ops, Some(&request)).await {
        Ok(reply) => reply,
        Err(response) => return response,
    };
    drop(incoming);
    json_response(StatusCode::OK, reply.text, None)
}

#[cfg(test)]
mod tests {
    use super::{attach_op, TYPES};

    #[test]
    fn the_ending_of_a_name_is_on_the_list_of_its_kind() {
        for (name, kind) in [
            ("a.pdf", None),
            ("A.PDF", None),
            ("a.png", None),
            ("a.png", Some("image")),
            ("a.png", Some("screenshot")),
            ("a.webm", Some("video")),
            ("a.docx", None),
            ("a.tar.gz", None),
        ] {
            assert!(TYPES.takes(name, kind), "{name} {kind:?}");
        }
        for (name, kind) in [
            ("a.exe", None),
            ("a.bat", None),
            ("a.ps1", None),
            ("a.html", None),
            ("a.htm", None),
            ("a.js", None),
            ("a.sh", None),
            ("a.lnk", None),
            ("a.dll", None),
            ("noending", None),
            ("upload", None),
            ("a.exe", Some("image")),
            ("a.pdf", Some("image")),
            ("a.svg", Some("screenshot")),
            ("a.mp4", Some("image")),
            ("a.png", Some("video")),
            // What tasks-desktop takes and a rule does not: a recording, a transcript, a kind that is not one here.
            ("a.m4a", None),
            ("a.vtt", None),
            ("a.webm", Some("audio")),
            ("a.vtt", Some("transcript")),
            // The engine reads a Markdown file below a rule set as a document of rules.
            ("a.md", None),
            ("a.markdown", None),
        ] {
            assert!(!TYPES.takes(name, kind), "{name} {kind:?}");
        }
    }

    #[test]
    fn a_kind_is_one_of_the_engines_or_refused() {
        assert_eq!(TYPES.kind(None), Ok(None));
        for kind in ["video", "image", "screenshot"] {
            assert_eq!(TYPES.kind(Some(kind)), Ok(Some(kind)));
        }
        for other in [
            "",
            "videos",
            "Video",
            "../x",
            "assets",
            "file",
            "board",
            "audio",
            "transcript",
        ] {
            assert!(TYPES.kind(Some(other)).is_err(), "{other:?}");
        }
    }

    #[test]
    fn the_op_names_a_kind_only_when_one_was_asked() {
        let plain = attach_op("DEP-01", "u1", "x.pdf", None);
        assert!(plain.get("kind").is_none());
        assert_eq!(plain["upload"], "u1");
        // The page names no folder and no source: the op has exactly these keys.
        assert_eq!(plain.as_object().map(serde_json::Map::len), Some(4));
        let video = attach_op("DEP-01", "u1", "x.webm", Some("video"));
        assert_eq!(video["kind"], "video");
    }
}
