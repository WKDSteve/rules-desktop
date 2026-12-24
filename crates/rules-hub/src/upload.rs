//! `POST /api/rules/upload?id=<rule id>`: a file from the page becomes a file of the rule.
//!
//! `kind=video|image|screenshot` puts it into the folder of its kind below `assets/` of the rule set (the engine's
//! `attach` with `kind`); without it the file lies in `assets/` itself. Another word is refused here: the folder is
//! never the page's to name. The rule is not changed: the answer carries the link for its text.
//!
//! The body is the file as it is, streamed to disk under a name the hub gives it, in a folder of the hub's own below
//! its configuration; the engine takes it from there (`upload`, `upload_dir`) and the hub removes it afterwards,
//! whatever came of it. The size is limited ([`DEFAULT_UPLOAD_MAX_BYTES`], `413 too_large`, asked up front when the
//! size is known and counted while the body streams in) and so is the type: the ending of the name must be on the
//! allow-list of its kind ([`extension_allowed`], `415 unsupported_type`), and the first bytes of a picture or a video
//! must be those of its format ([`content_matches`], `415 unsupported_type` too). The name the person sees travels in
//! `X-Upload-Name`, percent-encoded; a name with a control character or a `..` part is refused (`400 bad_name`,
//! [`refused_name`]), any other is cleaned here to what the engine takes as a file name.
//!
//! Only a rule of the held snapshot is attached to, and only one of a rule set that has a class on this device
//! ([`authorize`], as for every write). The engine is asked with a dry run before a byte is taken: a rule that is gone
//! or a name that is taken does not cost the transfer. It never replaces a file (`conflict`), and it takes the upload
//! only from the folder named here, after resolving every link.
//!
//! A shortened copy of the upload of tasks-desktop (`crates/tasks-hub/src/server/upload.rs` at
//! `tasks-desktop@71d9ed45`): no recording, no transcript, no phone, no board. A fix there belongs here too, until
//! both stand on one piece of appkit.

use std::io::Write as _;
use std::sync::atomic::{AtomicU64, Ordering};

use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;

use appkit_hub::{error_body, json_response, parse_query, single, too_many};
use axum::body::{Body, HttpBody};
use axum::extract::{RawQuery, State};
use axum::http::header::{self, HeaderMap};
use axum::http::StatusCode;
use axum::response::Response;
use serde_json::{json, Value};

use crate::answer::{ask, engine_failure, engine_unavailable};
use crate::engine::Calls;
use crate::routes::{no_snapshot, Shared};
use crate::write::authorize;

/// A transfer that sends nothing for this long is over: the guard sets no time on this route.
const STALLED_AFTER: Duration = Duration::from_secs(60);
/// The longest asset name: a file name has room for 255 bytes, and the slug's folder is in the path as well.
const MAX_NAME_BYTES: usize = 120;
/// The largest file one upload takes (ASVS 5.0 V5.2.1): a screenshot or a short clip as evidence of a rule fits. Smaller
/// than in tasks-desktop (2 GiB): the engine of the page copies the file within its time limit, there is no engine
/// process of its own for it here.
pub const DEFAULT_UPLOAD_MAX_BYTES: u64 = 256 * 1024 * 1024;
/// A file left behind by a hub that was killed is gone after this long.
const LEFTOVER_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

/// How many files of the page may be on their way at once, in units of the largest single file: the disk of the hub
/// holds them all until the engine has copied them, so a flood of parallel transfers would fill it.
const IN_FLIGHT_FILES: u64 = 2;

/// The bytes of all uploads that are on disk in the hub's folder right now.
static ON_DISK: AtomicU64 = AtomicU64::new(0);

/// A claim on the room for the bytes of one upload; gives them back when it goes.
struct Claim {
    counter: &'static AtomicU64,
    bytes: u64,
}

impl Claim {
    fn new(counter: &'static AtomicU64) -> Self {
        Self { counter, bytes: 0 }
    }

    /// Holds `bytes` altogether; false (and nothing more held) when that would pass `cap` for all uploads together.
    fn hold(&mut self, bytes: u64, cap: u64) -> bool {
        if bytes <= self.bytes {
            return true;
        }
        let more = bytes - self.bytes;
        let before = self.counter.fetch_add(more, Ordering::SeqCst);
        if before.saturating_add(more) > cap {
            self.counter.fetch_sub(more, Ordering::SeqCst);
            return false;
        }
        self.bytes = bytes;
        true
    }
}

impl Drop for Claim {
    fn drop(&mut self) {
        self.counter.fetch_sub(self.bytes, Ordering::SeqCst);
    }
}

/// The file while it is on its way; it goes when this does, also when the request is abandoned.
struct Incoming {
    path: PathBuf,
    /// Held as long as the file is on the disk.
    claim: Claim,
}

impl Drop for Incoming {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// A file name the hub gives: unique here, and nothing of it comes from the page.
fn fresh_name() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    format!(
        "u{millis}-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

/// Percent-decoding of the name the page sends. What does not decode stays as it is; the name is cleaned afterwards.
fn percent_decoded(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| text.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        if let Some(byte) = hex {
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A name the hub does not even clean: a control character (C0, DEL, C1: a NUL cuts a name short in some systems, a
/// newline splits a log line), a character that only formats text (a right-to-left override makes `gpj.exe` read as
/// `exe.jpg`), or a `..` part of a path. A plain separator is no reason (a client may send `C:\\dir\\file.txt`; the last
/// part is the name, see [`clean_name`]).
fn refused_name(name: &str) -> bool {
    let formatting = |c: char| {
        matches!(c,
            '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
    };
    name.chars().any(|c| c.is_control() || formatting(c))
        || name.split(['/', '\\']).any(|part| part == "..")
}

const IMAGES: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "heif", "bmp", "tif", "tiff", "svg",
];
const SCREENSHOTS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp"];
const VIDEOS: &[&str] = &["mp4", "m4v", "mov", "webm", "mkv", "avi", "ogv", "3gp"];
/// Documents, data and archives a person attaches to a rule. No `md`: the engine reads every Markdown file below a rule
/// set as a document of rules and refuses one. Nothing a system runs when it is opened (`exe`, `bat`,
/// `cmd`, `com`, `scr`, `msi`, `ps1`, `vbs`, `jar`, `lnk`, `sh`, `apk`, `dll`) and no page or script of a browser (`html`,
/// `htm`, `xhtml`, `js`, `mjs`): they are not on any list, so they are refused. Two that are taken can carry a script all
/// the same when somebody opens the file itself in a browser: `svg` (with the pictures) and `xml`. The hub never serves
/// an attached file, so nothing of them runs in its origin; a preview, should one come, shows an `svg` as an `<img>` only
/// or sends it with `Content-Disposition: attachment` and a policy of its own.
const DOCUMENTS: &[&str] = &[
    "pdf", "txt", "log", "csv", "tsv", "json", "jsonl", "yaml", "yml", "toml", "xml", "ini",
    "conf", "diff", "patch", "sql", "ics", "vcf", "eml", "rtf", "odt", "ods", "odp", "doc", "docx",
    "xls", "xlsx", "ppt", "pptx", "zip", "gz", "tgz", "tar", "7z",
];

/// Is the ending of the (cleaned) `name` one the hub takes? With a `kind` the ending must be one of that kind's (a
/// `.pdf` is no `image`); without, one of the documents or of any kind. A name with no ending is refused.
fn extension_allowed(name: &str, kind: Option<&str>) -> bool {
    let Some((_, ext)) = name.rsplit_once('.') else {
        return false;
    };
    let ext = ext.to_ascii_lowercase();
    let ext = ext.as_str();
    match kind {
        Some("image") => IMAGES.contains(&ext),
        Some("screenshot") => SCREENSHOTS.contains(&ext),
        Some("video") => VIDEOS.contains(&ext),
        None => [DOCUMENTS, IMAGES, VIDEOS]
            .iter()
            .any(|list| list.contains(&ext)),
        // A word that is no kind here has no list: nothing passes under it.
        Some(_) => false,
    }
}

/// How many bytes of the start of a file [`content_matches`] looks at.
const HEAD_BYTES: usize = 16;

/// Does the start of a file say what its ending says? A picture, a video or a voice note must begin the way its format
/// does: an `a.png` that is a script or a page is no picture, whatever the page called it. Documents and data have no
/// fixed start worth judging (a text may begin with anything), so they pass; an ending with no rule here passes too.
fn content_matches(name: &str, head: &[u8]) -> bool {
    let Some((_, ext)) = name.rsplit_once('.') else {
        return true;
    };
    let ext = ext.to_ascii_lowercase();
    let starts = |magic: &[u8]| head.starts_with(magic);
    let at = |from: usize, magic: &[u8]| head.get(from..from + magic.len()) == Some(magic);
    match ext.as_str() {
        "png" => starts(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]),
        "jpg" | "jpeg" => starts(&[0xff, 0xd8, 0xff]),
        "gif" => starts(b"GIF87a") || starts(b"GIF89a"),
        "webp" => starts(b"RIFF") && at(8, b"WEBP"),
        "bmp" => starts(b"BM"),
        "tif" | "tiff" => starts(&[b'I', b'I', 0x2a, 0]) || starts(&[b'M', b'M', 0, 0x2a]),
        "avif" | "heic" | "heif" | "mp4" | "m4v" | "m4a" | "3gp" => at(4, b"ftyp"),
        // A QuickTime file may begin with an atom other than `ftyp`.
        "mov" => [&b"ftyp"[..], b"moov", b"mdat", b"free", b"wide", b"skip"]
            .iter()
            .any(|atom| at(4, atom)),
        "webm" | "mkv" | "weba" => starts(&[0x1a, 0x45, 0xdf, 0xa3]),
        "avi" => starts(b"RIFF") && at(8, b"AVI "),
        "wav" => starts(b"RIFF") && at(8, b"WAVE"),
        "ogv" | "ogg" | "oga" | "opus" => starts(b"OggS"),
        "flac" => starts(b"fLaC"),
        "amr" => starts(b"#!AMR"),
        // MP3 and AAC: a tag, or the sync word of a frame.
        "mp3" | "aac" => {
            starts(b"ID3")
                || starts(b"ADIF")
                || (head.len() >= 2 && head[0] == 0xff && head[1] & 0xe0 == 0xe0)
        }
        "svg" => {
            let text = head.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(head);
            text.trim_ascii_start().first() == Some(&b'<')
        }
        _ => true,
    }
}

/// The first bytes of the file the hub wrote.
async fn head_of(path: &Path) -> std::io::Result<Vec<u8>> {
    let path = path.to_path_buf();
    tokio::task::spawn_blocking(move || {
        use std::io::Read as _;
        let mut head = vec![0u8; HEAD_BYTES];
        let mut file = std::fs::File::open(path)?;
        let mut filled = 0;
        while filled < HEAD_BYTES {
            let n = file.read(&mut head[filled..])?;
            if n == 0 {
                break;
            }
            filled += n;
        }
        head.truncate(filled);
        Ok(head)
    })
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))?
}

fn too_busy() -> Response {
    error_body(
        StatusCode::SERVICE_UNAVAILABLE,
        "upload_busy",
        "other files are on their way: try again in a moment",
    )
}

fn too_large() -> Response {
    error_body(
        StatusCode::PAYLOAD_TOO_LARGE,
        "too_large",
        "the file is larger than the hub takes",
    )
}

/// What the engine takes as an asset name: the last part of a path, letters and digits of any language and `_ . -`, no
/// `..`, starting with a letter, a digit or `_`, not ending in a dot. Nothing left of it: `upload`.
fn clean_name(name: &str) -> String {
    let cleaned = clean_chars(name);
    // `nul` and its like are devices on Windows, whatever comes after the first dot: the engine refuses them.
    let device = cleaned.split('.').next().unwrap_or("").to_ascii_lowercase();
    let numbered = device
        .strip_prefix("com")
        .or_else(|| device.strip_prefix("lpt"))
        .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit());
    if numbered || matches!(device.as_str(), "con" | "prn" | "aux" | "nul") {
        return format!("_{cleaned}");
    }
    cleaned
}

fn clean_chars(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let mut out = String::new();
    for c in last.trim().chars() {
        let keep = c.is_alphanumeric() || matches!(c, '_' | '.' | '-');
        let c = if keep { c } else { '-' };
        // Two dots in a row are what the engine refuses, and they say nothing in a name.
        if c == '.' && out.ends_with('.') {
            continue;
        }
        out.push(c);
    }
    let out = out.trim_start_matches(['.', '-']).trim_end_matches('.');
    let mut short = String::new();
    // The end stays: it is the kind of the file.
    let (stem, ext) = match out.rsplit_once('.') {
        Some((stem, ext)) if ext.len() <= 16 && !stem.is_empty() => (stem, Some(ext)),
        _ => (out, None),
    };
    let room = MAX_NAME_BYTES - ext.map_or(0, |e| e.len() + 1);
    for c in stem.chars() {
        if short.len() + c.len_utf8() > room {
            break;
        }
        short.push(c);
    }
    let short = short.trim_end_matches('.');
    if short.is_empty() {
        return "upload".to_owned();
    }
    match ext {
        Some(ext) => format!("{short}.{ext}"),
        None => short.to_owned(),
    }
}

/// Remove what a hub that was killed left in the folder.
pub(crate) fn sweep_leftovers(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|at| at.elapsed().ok())
            .is_some_and(|age| age > LEFTOVER_AFTER);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn too_little_room() -> Response {
    error_body(
        StatusCode::INSUFFICIENT_STORAGE,
        "disk_full",
        "there is no room for the file on the disk of the hub",
    )
}

/// The file in the hub's folder, written as it arrives. With a known size the room is taken first, so that a disk that
/// is too small says so before the transfer.
#[allow(clippy::result_large_err)]
async fn receive(
    dir: PathBuf,
    size: Option<u64>,
    max: u64,
    room: (&'static AtomicU64, u64),
    body: Body,
) -> Result<(Incoming, u64), Response> {
    let (counter, cap) = room;
    let mut claim = Claim::new(counter);
    // A size that is known is held at once: the second big file waits outside, not half way.
    if size.is_some_and(|size| !claim.hold(size, cap)) {
        return Err(too_busy());
    }
    let failed = |e: std::io::Error| {
        if e.kind() == std::io::ErrorKind::StorageFull {
            too_little_room()
        } else {
            eprintln!("upload: {e}");
            error_body(
                StatusCode::INTERNAL_SERVER_ERROR,
                "upload_failed",
                "the file could not be written",
            )
        }
    };
    let (mut file, mut incoming) = tokio::task::spawn_blocking(move || {
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(fresh_name());
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        let incoming = Incoming { path, claim };
        if let Some(size) = size {
            file.set_len(size)?;
        }
        Ok::<_, std::io::Error>((file, incoming))
    })
    .await
    .map_err(|_| too_little_room())?
    .map_err(failed)?;

    let mut body = body;
    let mut written = 0u64;
    loop {
        let next = std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx));
        let chunk = match tokio::time::timeout(STALLED_AFTER, next).await {
            Err(_) => {
                return Err(error_body(
                    StatusCode::REQUEST_TIMEOUT,
                    "upload_stalled",
                    "the transfer stopped",
                ));
            }
            Ok(None) => break,
            Ok(Some(Err(_))) => {
                return Err(error_body(
                    StatusCode::BAD_REQUEST,
                    "upload_broken",
                    "the transfer broke off",
                ));
            }
            // A frame that is no data (trailers) carries nothing of the file.
            Ok(Some(Ok(frame))) => match frame.into_data() {
                Ok(chunk) => chunk,
                Err(_) => continue,
            },
        };
        written += chunk.len() as u64;
        // A body without a size, or with a false one, is counted as it comes: it stops at the limit.
        if written > max {
            return Err(too_large());
        }
        // The files on their way together stay within the room of the hub (a body of no or a false size is held as it comes).
        if !incoming.claim.hold(written, cap) {
            return Err(too_busy());
        }
        file = tokio::task::spawn_blocking(move || file.write_all(&chunk).map(|()| file))
            .await
            .map_err(|_| too_little_room())?
            .map_err(failed)?;
    }
    // Fewer bytes than were announced is a transfer that broke off, whatever the connection says.
    if size.is_some_and(|s| s != written) {
        return Err(error_body(
            StatusCode::BAD_REQUEST,
            "upload_broken",
            "the transfer broke off",
        ));
    }
    tokio::task::spawn_blocking(move || file.flush())
        .await
        .map_err(|_| too_little_room())?
        .map_err(failed)?;
    Ok((incoming, written))
}

/// The kinds of a file the engine has a folder for (`attach` with `kind`).
const KINDS: [&str; 3] = ["video", "image", "screenshot"];

/// The kind the page asked for: none, one of [`KINDS`], or `Err` for another word.
fn asked_kind(value: Option<&str>) -> Result<Option<&'static str>, ()> {
    match value {
        None => Ok(None),
        Some(word) => KINDS
            .iter()
            .find(|kind| **kind == word)
            .map(|kind| Some(*kind))
            .ok_or(()),
    }
}

/// The `attach` of an upload; `kind` only when asked.
fn attach_op(id: &str, upload: &str, name: &str, kind: Option<&str>) -> Value {
    let mut op = json!({ "op": "attach", "id": id, "upload": upload, "name": name });
    if let Some(kind) = kind {
        op["kind"] = json!(kind);
    }
    op
}

/// The header with the name of the file.
static UPLOAD_NAME: header::HeaderName = header::HeaderName::from_static("x-upload-name");

/// `POST /api/rules/upload?id=<rule id>[&kind=video|image|screenshot]`, the body the file, `X-Upload-Name` its name.
/// The answer is the engine's `rules.result` with one entry (`attached`: the copy inside the rule set and the link).
pub(crate) async fn upload(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let params = match parse_query(query.as_deref(), &["id", "kind"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Ok(kind) = asked_kind(params.get("kind").map(String::as_str)) else {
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
    let Ok(Some(raw_name)) = single(&headers, &UPLOAD_NAME) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_name",
            "X-Upload-Name names the file",
        );
    };
    let decoded = percent_decoded(&raw_name);
    if refused_name(&decoded) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_name",
            "the name has a control character or a .. part",
        );
    }
    let name = clean_name(&decoded);
    if !extension_allowed(&name, kind) {
        return error_body(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_type",
            "the hub takes no file of this type here",
        );
    }
    let size = match single(&headers, &header::CONTENT_LENGTH) {
        Ok(Some(text)) => text.parse::<u64>().ok(),
        _ => None,
    };
    if size.is_some_and(|size| size > rt.upload_max_bytes) {
        return too_large();
    }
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
    let (incoming, _written) = match receive(
        dir.clone(),
        size,
        rt.upload_max_bytes,
        (
            &ON_DISK,
            rt.upload_max_bytes.saturating_mul(IN_FLIGHT_FILES),
        ),
        body,
    )
    .await
    {
        Ok(done) => done,
        Err(response) => return response,
    };
    // The start of the file must be what its ending says (a picture, a video): the name came from the page.
    match head_of(&incoming.path).await {
        Ok(head) if content_matches(&name, &head) => {}
        Ok(_) => {
            return error_body(
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "unsupported_type",
                "the content of the file is not what its ending says",
            )
        }
        Err(e) => {
            eprintln!("upload: {e}");
            return error_body(
                StatusCode::INTERNAL_SERVER_ERROR,
                "upload_failed",
                "the file could not be read",
            );
        }
    }
    let Some(file_name) = incoming.path.file_name().and_then(|n| n.to_str()) else {
        return error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "upload_failed",
            "the file could not be written",
        );
    };
    let request = json!({
        "ops": [attach_op(&id, file_name, &name, kind)],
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
    use super::{
        asked_kind, attach_op, clean_name, content_matches, extension_allowed, percent_decoded,
        receive, refused_name, AtomicU64, Ordering,
    };
    use crate::scratch::Scratch;

    #[test]
    fn a_name_with_a_control_character_or_a_way_up_is_refused() {
        for bad in [
            "a\0.png",
            "a\n.png",
            "a\r\nX: y.png",
            "a\u{7f}.png",
            "a\u{85}.png",
            "a\u{202e}gpj.exe",
            "../x.png",
            "a/../x.png",
            "..\\x.png",
            "..",
            "a\tb.png",
        ] {
            assert!(refused_name(bad), "{bad:?}");
        }
        for good in [
            "a.png",
            "C:\\dir\\a.png",
            "/tmp/a.png",
            "Übersicht.md",
            "a..b.txt",
            ".hidden",
        ] {
            assert!(!refused_name(good), "{good:?}");
        }
        // The percent-encoded form is judged after it is decoded.
        assert!(refused_name(&percent_decoded("a%00.png")));
        assert!(refused_name(&percent_decoded("%2e%2e%2fx.png")));
    }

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
            assert!(extension_allowed(name, kind), "{name} {kind:?}");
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
            assert!(!extension_allowed(name, kind), "{name} {kind:?}");
        }
    }

    #[test]
    fn the_start_of_a_picture_or_a_recording_says_what_its_ending_says() {
        let png = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];
        let mut mp4 = vec![0, 0, 0, 0x18];
        mp4.extend_from_slice(b"ftypmp42");
        let mut webp = b"RIFF".to_vec();
        webp.extend_from_slice(&[1, 2, 3, 4]);
        webp.extend_from_slice(b"WEBPVP8 ");
        for (name, head) in [
            ("a.png", &png[..]),
            ("A.PNG", &png[..]),
            ("a.jpg", &[0xff, 0xd8, 0xff, 0xe0][..]),
            ("a.gif", b"GIF89a.."),
            ("a.webp", &webp[..]),
            ("a.mp4", &mp4[..]),
            ("a.m4a", &mp4[..]),
            ("a.webm", &[0x1a, 0x45, 0xdf, 0xa3, 1][..]),
            ("a.mp3", b"ID3\x04"),
            ("a.mp3", &[0xff, 0xfb, 0x90][..]),
            ("a.svg", b"\xef\xbb\xbf <svg xmlns"),
            // No rule for documents or an ending without one.
            ("a.txt", b"anything"),
            ("a.pdf", b""),
        ] {
            assert!(content_matches(name, head), "{name}");
        }
        for (name, head) in [
            ("a.png", &b"<script>alert(1)</script>"[..]),
            ("a.png", b""),
            ("a.jpg", &png[..]),
            ("a.gif", b"GIF"),
            ("a.webp", b"RIFF\0\0\0\0WAVE"),
            ("a.mp4", b"not really a video"),
            ("a.m4a", b"m4a"),
            ("a.webm", b"x"),
            ("a.mp3", b"MZ\x90"),
            ("a.svg", b"MZ\x90"),
        ] {
            assert!(!content_matches(name, head), "{name}");
        }
    }

    /// A body that sends more than the limit is stopped, whatever its header says (here: none).
    #[tokio::test]
    async fn a_body_over_the_limit_is_stopped_as_it_comes() {
        let scratch = Scratch::new("upload-limit");
        let dir = scratch.join("uploads");
        let body = axum::body::Body::from(vec![0u8; 100]);
        let over = receive(dir.clone(), None, 99, (&FREE, u64::MAX), body).await;
        assert_eq!(over.err().map(|r| r.status().as_u16()), Some(413));
        let body = axum::body::Body::from(vec![0u8; 100]);
        let exact = receive(dir.clone(), None, 100, (&FREE, u64::MAX), body).await;
        assert_eq!(exact.ok().map(|(_, n)| n), Some(100));
        let left = std::fs::read_dir(&dir).map_or(0, Iterator::count);
        assert_eq!(left, 0, "a file that was refused or dropped is gone");
    }

    static FREE: AtomicU64 = AtomicU64::new(0);
    static ROOM: AtomicU64 = AtomicU64::new(0);

    /// Files on their way together may not pass the room of the hub: the one that would is turned away at once (known
    /// size) or when its bytes pass it (no size), and what a file held is given back when it is gone.
    #[tokio::test]
    async fn files_on_their_way_together_stay_within_the_room() {
        let scratch = Scratch::new("upload-room");
        let dir = scratch.join("uploads");
        let Ok(first) = receive(
            dir.clone(),
            Some(60),
            100,
            (&ROOM, 100),
            axum::body::Body::from(vec![0u8; 60]),
        )
        .await
        else {
            panic!("the first file fits");
        };
        assert_eq!(ROOM.load(Ordering::SeqCst), 60);
        // Known size: refused before a byte is read.
        let known = receive(
            dir.clone(),
            Some(60),
            100,
            (&ROOM, 100),
            axum::body::Body::from(vec![0u8; 60]),
        )
        .await;
        assert_eq!(known.err().map(|r| r.status().as_u16()), Some(503));
        // No size: stopped when its bytes pass the room.
        let unknown = receive(
            dir.clone(),
            None,
            100,
            (&ROOM, 100),
            axum::body::Body::from(vec![0u8; 60]),
        )
        .await;
        assert_eq!(unknown.err().map(|r| r.status().as_u16()), Some(503));
        assert_eq!(ROOM.load(Ordering::SeqCst), 60, "a refusal holds nothing");
        drop(first);
        assert_eq!(
            ROOM.load(Ordering::SeqCst),
            0,
            "a gone file gives its room back"
        );
        let again = receive(
            dir.clone(),
            Some(60),
            100,
            (&ROOM, 100),
            axum::body::Body::from(vec![0u8; 60]),
        )
        .await;
        assert!(again.is_ok());
    }

    #[test]
    fn a_kind_is_one_of_the_engines_or_refused() {
        assert_eq!(asked_kind(None), Ok(None));
        for kind in ["video", "image", "screenshot"] {
            assert_eq!(asked_kind(Some(kind)), Ok(Some(kind)));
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
            assert_eq!(asked_kind(Some(other)), Err(()), "{other:?}");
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

    #[test]
    fn a_name_is_what_the_engine_takes_as_an_asset() {
        assert_eq!(clean_name("report.pdf"), "report.pdf");
        assert_eq!(clean_name("My Report (2).pdf"), "My-Report--2-.pdf");
        assert_eq!(clean_name(r"C:\Users\me\secret.txt"), "secret.txt");
        assert_eq!(clean_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_name("..hidden"), "hidden");
        assert_eq!(clean_name("a..b.txt"), "a.b.txt");
        assert_eq!(clean_name("trailing."), "trailing");
        assert_eq!(clean_name("Übersicht.md"), "Übersicht.md");
        assert_eq!(clean_name("a\u{85}b"), "a-b");
        for device in ["aux.h", "NUL", "con", "COM1.txt", "lpt9"] {
            assert_eq!(clean_name(device), format!("_{device}"));
        }
        assert_eq!(clean_name("console.log"), "console.log");
        assert_eq!(clean_name("com10.txt"), "com10.txt");
        for nothing in ["", "...", "---", "/", " "] {
            assert_eq!(clean_name(nothing), "upload", "{nothing:?}");
        }
        let long = format!("{}.tar", "x".repeat(400));
        let short = clean_name(&long);
        assert!(short.len() <= 120, "{}", short.len());
        assert!(short.ends_with(".tar"));
    }

    #[test]
    fn a_name_comes_percent_encoded() {
        assert_eq!(percent_decoded("a%20b.txt"), "a b.txt");
        assert_eq!(percent_decoded("%C3%9Cbersicht.md"), "Übersicht.md");
        assert_eq!(percent_decoded("100%"), "100%");
        assert_eq!(percent_decoded("%zz"), "%zz");
    }
}
