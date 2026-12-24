//! `POST /api/rules/upload` against a running hub: who may send a file, what is taken, where the bytes are while the
//! engine copies them, and that nothing of a refused or broken transfer stays on the disk.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use appkit_hub::engine::{CallFuture, Engine, Method, Reply};
use appkit_hub::{HubStatus, Limits, RunningServer};
use appkit_testkit::wire::{request, send};
use rules_hub::sources::{Class, SourcePolicy};
use serde_json::{json, Value};
use tokio::io::AsyncWriteExt;

mod common;

use common::scratch::Scratch;
use common::{post, session};

const HELLO: &str = include_str!("fixtures/golden/hello.json");
const SNAPSHOT: &str = include_str!("fixtures/golden/snapshot.json");

/// The start of a PNG, and bytes after it.
const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];

const WOULD: &str = r#"{"kind":"rules.result","ok":true,"dry_run":true,"results":[{"n":1,"op":"attach","ok":true,"id":"DEP-01","outcome":"would_attach","changed_ids":[],"attached":{"file":"assets/DEP-01-a.png","link":"![DEP-01-a.png](../assets/DEP-01-a.png)"}}]}"#;
const ATTACHED: &str = r#"{"kind":"rules.result","ok":true,"dry_run":false,"results":[{"n":1,"op":"attach","ok":true,"id":"DEP-01","outcome":"attached","changed_ids":[],"attached":{"file":"assets/DEP-01-a.png","link":"![DEP-01-a.png](../assets/DEP-01-a.png)"}}]}"#;
const TAKEN: &str = r#"{"kind":"rules.result","ok":false,"dry_run":true,"results":[{"n":1,"op":"attach","ok":false,"changed_ids":[],"error":{"code":"conflict","message":"attach: assets/DEP-01-a.png is there already","details":{"file":"assets/DEP-01-a.png"}}}]}"#;

/// An engine in the process: it keeps every `ops` request and, for a write, the bytes of the upload it was pointed at.
struct FakeEngine {
    dry: Mutex<String>,
    asked: Mutex<Vec<Value>>,
    /// The bytes the file had when the engine was asked to copy it.
    seen: Mutex<Option<Vec<u8>>>,
}

impl FakeEngine {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            dry: Mutex::new(WOULD.to_owned()),
            asked: Mutex::new(Vec::new()),
            seen: Mutex::new(None),
        })
    }

    fn asked(&self) -> Vec<Value> {
        self.asked.lock().unwrap().clone()
    }
}

impl Engine for FakeEngine {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            let text = match method.as_str() {
                "hello" => HELLO.trim_end().to_owned(),
                "snapshot" => SNAPSHOT.trim_end().to_owned(),
                "ops" => {
                    let p = params.cloned().unwrap_or(Value::Null);
                    self.asked.lock().unwrap().push(p.clone());
                    if p["dry_run"] == Value::Bool(true) {
                        self.dry.lock().unwrap().clone()
                    } else {
                        let dir = p["upload_dir"].as_str().unwrap_or_default();
                        let name = p["ops"][0]["upload"].as_str().unwrap_or_default();
                        *self.seen.lock().unwrap() = std::fs::read(Path::new(dir).join(name)).ok();
                        ATTACHED.to_owned()
                    }
                }
                other => panic!("the fake engine was asked {other}"),
            };
            Ok(Reply {
                kind: method.reply_kind().to_owned(),
                text,
            })
        })
    }
}

struct Hub {
    server: RunningServer,
    token: String,
    uploads: PathBuf,
    // Last: the hub is gone before its folder is removed.
    _scratch: Scratch,
}

/// Everything has a class on this device: what a write needs.
fn internal() -> Arc<SourcePolicy> {
    Arc::new(SourcePolicy::default().with_default(Some(Class::Internal)))
}

async fn start_with(
    engine: &Arc<FakeEngine>,
    sources: Arc<SourcePolicy>,
    max_bytes: Option<u64>,
    takes_files: bool,
) -> Hub {
    let scratch = Scratch::new("upload");
    let uploads = scratch.join("uploads");
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = rules_hub::start(rules_hub::Start {
        addr: "127.0.0.1:0".parse().unwrap(),
        limits: Limits::default(),
        clock: Arc::new(ManualClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: Secret::generate(CODE_BYTES).unwrap(),
        status: HubStatus {
            engine_ready: true,
            problem: None,
            capabilities: vec!["hello".into(), "snapshot".into(), "ops".into()],
        },
        engine: Some(Arc::clone(engine) as Arc<dyn Engine>),
        host: None,
        sources,
        watch: None,
        editor: None,
        login: None,
        ui: rules_hub::ui::UiFiles::none(),
        project: None,
        config_dir: None,
        upload_dir: takes_files.then(|| uploads.clone()),
        upload_max_bytes: max_bytes,
    })
    .await
    .expect("the hub starts");
    let token = session(&server, &control).await;
    Hub {
        server,
        token,
        uploads,
        _scratch: scratch,
    }
}

async fn start(engine: &Arc<FakeEngine>) -> Hub {
    start_with(engine, internal(), None, true).await
}

impl Hub {
    fn host(&self) -> String {
        format!("127.0.0.1:{}", self.server.addr().port())
    }

    /// A file as the page sends it: the body as it is, the name in `X-Upload-Name`.
    async fn upload(&self, query: &str, name: &str, body: &[u8]) -> appkit_testkit::wire::Reply {
        self.upload_as(Some(&self.token), None, query, Some(name), body)
            .await
    }

    async fn upload_as(
        &self,
        token: Option<&str>,
        origin: Option<&str>,
        query: &str,
        name: Option<&str>,
        body: &[u8],
    ) -> appkit_testkit::wire::Reply {
        let host = self.host();
        let own = format!("http://{host}");
        let len = body.len().to_string();
        let bearer = token.map(|t| format!("Bearer {t}"));
        let mut headers = vec![
            ("Host", host.as_str()),
            ("Origin", origin.unwrap_or(own.as_str())),
            ("Content-Type", "application/octet-stream"),
            ("Content-Length", len.as_str()),
        ];
        if let Some(b) = &bearer {
            headers.push(("Authorization", b.as_str()));
        }
        if let Some(name) = name {
            headers.push(("X-Upload-Name", name));
        }
        let path = format!("/api/rules/upload?{query}");
        send(self.server.addr(), request("POST", &path, &headers, body)).await
    }

    /// The files in the hub's folder for uploads right now.
    fn left(&self) -> usize {
        std::fs::read_dir(&self.uploads).map_or(0, Iterator::count)
    }

    /// Waits until the folder for uploads is empty; false when it is not after a few seconds.
    async fn empties(&self) -> bool {
        for _ in 0..100 {
            if self.left() == 0 {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        false
    }
}

#[tokio::test]
async fn a_file_of_the_page_reaches_the_engine_from_the_hub_s_folder_and_is_gone_afterwards() {
    let engine = FakeEngine::new();
    let hub = start(&engine).await;
    let r = hub
        .upload("id=DEP-01&kind=screenshot", "crash%20shot.png", PNG)
        .await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.body, ATTACHED, "the engine's answer, byte for byte");
    let asked = engine.asked();
    assert_eq!(
        asked.len(),
        2,
        "a dry run before the transfer, then the write"
    );
    // Asked first, before a byte is taken: no file is named yet.
    assert_eq!(asked[0]["dry_run"], true);
    assert_eq!(asked[0]["ops"][0]["upload"], "pending");
    let folder = hub.uploads.to_string_lossy().into_owned();
    for request in &asked {
        assert_eq!(request["upload_dir"], folder.as_str());
        let op = &request["ops"][0];
        assert_eq!(op["op"], "attach");
        assert_eq!(op["id"], "DEP-01");
        assert_eq!(
            op["name"], "crash-shot.png",
            "the name is cleaned by the hub"
        );
        assert_eq!(op["kind"], "screenshot");
    }
    // The write names a file the hub made up: nothing of it is the page's.
    let given = asked[1]["ops"][0]["upload"].as_str().unwrap();
    assert!(
        given.starts_with('u') && !given.contains("crash"),
        "{given}"
    );
    assert!(asked[1].get("dry_run").is_none());
    assert_eq!(engine.seen.lock().unwrap().as_deref(), Some(PNG));
    assert_eq!(
        hub.left(),
        0,
        "the hub removes the file when the engine has it"
    );
}

#[tokio::test]
async fn only_a_session_of_this_origin_sends_a_file() {
    let engine = FakeEngine::new();
    let hub = start(&engine).await;
    let nobody = hub
        .upload_as(None, None, "id=DEP-01", Some("a.png"), PNG)
        .await;
    assert_eq!(nobody.status, 401, "{nobody:?}");
    let wrong = hub
        .upload_as(Some("0000"), None, "id=DEP-01", Some("a.png"), PNG)
        .await;
    assert_eq!(wrong.status, 401, "{wrong:?}");
    let foreign = hub
        .upload_as(
            Some(&hub.token),
            Some("http://evil.example"),
            "id=DEP-01",
            Some("a.png"),
            PNG,
        )
        .await;
    assert_eq!(foreign.status, 403, "{foreign:?}");
    assert!(engine.asked().is_empty(), "the engine is not asked");
    assert_eq!(hub.left(), 0);
}

#[tokio::test]
async fn a_rule_that_is_not_held_or_has_no_class_gets_no_file() {
    let engine = FakeEngine::new();
    let hub = start(&engine).await;
    let unknown = hub.upload("id=DEP-99", "a.png", PNG).await;
    assert_eq!(unknown.status, 404, "{unknown:?}");
    assert_eq!(unknown.json()["error"]["code"], "not_found");
    // No sources.json: every rule set is unclassified, shown and never written.
    let closed = start_with(&engine, Arc::default(), None, true).await;
    let refused = closed.upload("id=DEP-01", "a.png", PNG).await;
    assert_eq!(refused.status, 403, "{refused:?}");
    assert_eq!(refused.json()["error"]["code"], "write_refused");
    assert!(engine.asked().is_empty(), "the engine is not asked");
    assert_eq!(hub.left() + closed.left(), 0);
}

#[tokio::test]
async fn the_query_and_the_name_are_judged_before_anything_is_taken() {
    let engine = FakeEngine::new();
    let hub = start(&engine).await;
    for (query, name, status, code) in [
        ("id=DEP-01&kind=audio", Some("a.png"), 400, "bad_query"),
        ("id=DEP-01&kind=../x", Some("a.png"), 400, "bad_query"),
        ("id=DEP-01&dir=assets", Some("a.png"), 400, "bad_query"),
        ("kind=image", Some("a.png"), 400, "bad_query"),
        ("id=DEP-01", None, 400, "bad_name"),
        ("id=DEP-01", Some("a%00.png"), 400, "bad_name"),
        ("id=DEP-01", Some("..%2Fa.png"), 400, "bad_name"),
        ("id=DEP-01", Some("a%E2%80%AEgnp.exe"), 400, "bad_name"),
        ("id=DEP-01", Some("a.exe"), 415, "unsupported_type"),
        ("id=DEP-01", Some("a.html"), 415, "unsupported_type"),
        ("id=DEP-01", Some("notes.md"), 415, "unsupported_type"),
        ("id=DEP-01", Some("noending"), 415, "unsupported_type"),
        (
            "id=DEP-01&kind=video",
            Some("a.png"),
            415,
            "unsupported_type",
        ),
        (
            "id=DEP-01&kind=image",
            Some("a.pdf"),
            415,
            "unsupported_type",
        ),
    ] {
        let r = hub
            .upload_as(Some(&hub.token), None, query, name, PNG)
            .await;
        assert_eq!(r.status, status, "{query} {name:?}: {r:?}");
        assert_eq!(r.json()["error"]["code"], code, "{query} {name:?}");
    }
    assert!(engine.asked().is_empty(), "the engine is not asked");
    assert_eq!(hub.left(), 0);
}

#[tokio::test]
async fn the_names_windows_changes_reach_the_engine_cleaned() {
    let engine = FakeEngine::new();
    let hub = start(&engine).await;
    for (sent, cleaned) in [
        ("nul.png", "_nul.png"),
        ("COM1.png", "_COM1.png"),
        ("a.png.", "a.png"),
        ("a%20.png", "a-.png"),
        ("a%3Ab.png", "a-b.png"),
        ("C%3A%5Cdir%5Ca.png", "a.png"),
    ] {
        let r = hub.upload("id=DEP-01", sent, PNG).await;
        assert_eq!(r.status, 200, "{sent}: {r:?}");
        let asked = engine.asked();
        assert_eq!(asked.last().unwrap()["ops"][0]["name"], cleaned, "{sent}");
    }
    assert_eq!(hub.left(), 0);
}

#[tokio::test]
async fn a_file_whose_start_is_not_what_its_ending_says_is_refused_and_removed() {
    let engine = FakeEngine::new();
    let hub = start(&engine).await;
    let r = hub
        .upload(
            "id=DEP-01&kind=image",
            "a.png",
            b"<script>alert(1)</script>",
        )
        .await;
    assert_eq!(r.status, 415, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "unsupported_type");
    assert_eq!(
        engine.asked().len(),
        1,
        "only the dry run: nothing was attached"
    );
    assert!(hub.empties().await, "the file is gone");
}

#[tokio::test]
async fn a_file_over_the_limit_is_refused_by_its_announced_size_and_by_its_bytes() {
    let engine = FakeEngine::new();
    let hub = start_with(&engine, internal(), Some(10), true).await;
    // Announced: refused before the engine is asked and before a byte is read.
    let announced = hub.upload("id=DEP-01", "a.png", PNG).await;
    assert_eq!(announced.status, 413, "{announced:?}");
    assert_eq!(announced.json()["error"]["code"], "too_large");
    assert!(engine.asked().is_empty());
    // No size given (chunked): counted as it comes.
    let host = hub.host();
    let origin = format!("http://{host}");
    let bearer = format!("Bearer {}", hub.token);
    let mut raw = request(
        "POST",
        "/api/rules/upload?id=DEP-01",
        &[
            ("Host", host.as_str()),
            ("Origin", origin.as_str()),
            ("Authorization", bearer.as_str()),
            ("Content-Type", "application/octet-stream"),
            ("Transfer-Encoding", "chunked"),
            ("X-Upload-Name", "a.png"),
        ],
        b"",
    );
    raw.extend_from_slice(b"c\r\n");
    raw.extend_from_slice(PNG);
    raw.extend_from_slice(b"\r\n0\r\n\r\n");
    let counted = send(hub.server.addr(), raw).await;
    assert_eq!(counted.status, 413, "{counted:?}");
    assert!(hub.empties().await, "the part that came is gone");
    assert!(
        engine.asked().iter().all(|r| r["dry_run"] == true),
        "nothing was attached"
    );
    // At the limit a file passes.
    let fits = start_with(&engine, internal(), Some(PNG.len() as u64), true).await;
    // The room for files on their way is one count for the process (a process is one hub), and the room of this hub is
    // two of its small files: while a file of another test of this binary is on the disk, this hub says it is busy.
    let mut status = 503;
    for _ in 0..100 {
        status = fits.upload("id=DEP-01", "a.png", PNG).await.status;
        if status != 503 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(status, 200);
}

#[tokio::test]
async fn a_transfer_that_breaks_off_leaves_nothing_and_attaches_nothing() {
    let engine = FakeEngine::new();
    let hub = start(&engine).await;
    let host = hub.host();
    let head = format!(
        "POST /api/rules/upload?id=DEP-01 HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\nAuthorization: Bearer {}\r\nContent-Type: application/octet-stream\r\nContent-Length: 1000\r\nX-Upload-Name: a.png\r\n\r\n",
        hub.token
    );
    let mut stream = tokio::net::TcpStream::connect(hub.server.addr())
        .await
        .unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    stream.write_all(PNG).await.unwrap();
    stream.flush().await.unwrap();
    // The hub has asked the engine and holds the part that came.
    for _ in 0..100 {
        if !engine.asked().is_empty() && hub.left() == 1 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(
        hub.left(),
        1,
        "the part is on the disk while the transfer goes"
    );
    drop(stream);
    assert!(hub.empties().await, "the part is gone with the transfer");
    assert_eq!(
        engine.asked().len(),
        1,
        "only the dry run: nothing was attached"
    );
}

#[tokio::test]
async fn what_the_engine_refuses_up_front_costs_no_transfer() {
    let engine = FakeEngine::new();
    *engine.dry.lock().unwrap() = TAKEN.to_owned();
    let hub = start(&engine).await;
    let r = hub.upload("id=DEP-01", "a.png", PNG).await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(r.body, TAKEN, "the engine's refusal, as it said it");
    assert_eq!(engine.asked().len(), 1);
    assert!(!hub.uploads.exists(), "no byte was written");
}

#[tokio::test]
async fn a_hub_without_a_folder_for_uploads_takes_no_file() {
    let engine = FakeEngine::new();
    let hub = start_with(&engine, internal(), None, false).await;
    let r = hub.upload("id=DEP-01", "a.png", PNG).await;
    assert_eq!(r.status, 404, "{r:?}");
    assert_eq!(r.json()["error"]["code"], "not_available");
    assert!(engine.asked().is_empty());
}

#[tokio::test]
async fn the_page_names_no_folder_and_attaches_nothing_through_ops() {
    let engine = FakeEngine::new();
    let hub = start(&engine).await;
    let attach = json!({
        "schema": 1,
        "ops": [{ "op": "attach", "id": "DEP-01", "upload": "x", "name": "a.png" }],
    });
    let folder = json!({
        "schema": 1,
        "upload_dir": "C:/Users",
        "ops": [{ "op": "set", "id": "DEP-01", "patch": { "severity": "critical" } }],
    });
    let in_an_op = json!({
        "schema": 1,
        "ops": [{ "op": "set", "id": "DEP-01", "patch": { "severity": "critical" }, "upload_dir": "C:/Users" }],
    });
    let upload_in_an_op = json!({
        "schema": 1,
        "dry_run": true,
        "ops": [{ "op": "set", "id": "DEP-01", "patch": { "severity": "critical" }, "upload": "x" }],
    });
    let in_opts = json!({
        "schema": 1,
        "opts": { "upload_dir": "C:/Users" },
        "ops": [{ "op": "set", "id": "DEP-01", "patch": { "severity": "critical" } }],
    });
    for body in [attach, folder, in_an_op, upload_in_an_op, in_opts] {
        let r = post(
            &hub.server,
            "/api/rules/ops",
            Some(&hub.token),
            &body.to_string(),
        )
        .await;
        assert_eq!(r.status, 400, "{body}: {r:?}");
    }
    assert!(engine.asked().is_empty(), "the engine is not asked");
}
