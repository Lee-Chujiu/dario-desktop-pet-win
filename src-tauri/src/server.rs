use crate::models::{HookPayload, PetEventEnvelope, QueueSnapshot};
use axum::{
    extract::State,
    routing::{get, post},
    Json, Router,
};
use serde_json::{json, Value};
use std::sync::Arc;

pub trait ServerCallbacks: Send + Sync + 'static {
    fn on_hook(&self, payload: HookPayload) -> PetEventEnvelope;
    fn on_pop(&self, task_id: Option<String>) -> Option<PetEventEnvelope>;
    fn get_snapshot(&self) -> QueueSnapshot;
}

pub fn build_router(cb: Arc<dyn ServerCallbacks>) -> Router {
    Router::new()
        .route("/api/health", get(health))
        .route("/api/state", get(get_state))
        .route("/api/hook", post(post_hook))
        .route("/api/pop", post(post_pop))
        .with_state(cb)
}

async fn health() -> Json<Value> {
    Json(json!({
        "ok": true,
        "app": "dario-desktop-pet",
        "version": "0.1.0",
        "accessibilityTrusted": crate::focus::is_accessibility_trusted()
    }))
}

async fn get_state(State(cb): State<Arc<dyn ServerCallbacks>>) -> Json<QueueSnapshot> {
    Json(cb.get_snapshot())
}

async fn post_hook(
    State(cb): State<Arc<dyn ServerCallbacks>>,
    Json(payload): Json<HookPayload>,
) -> Json<PetEventEnvelope> {
    Json(cb.on_hook(payload))
}

#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct PopBody {
    task_id: Option<String>,
}

async fn post_pop(
    State(cb): State<Arc<dyn ServerCallbacks>>,
    body: Option<Json<PopBody>>,
) -> Json<Value> {
    let tid = body.and_then(|b| b.0.task_id);
    match cb.on_pop(tid) {
        Some(env) => Json(serde_json::to_value(env).unwrap_or_else(|_| json!({ "ok": true }))),
        None => Json(json!({ "ok": false, "empty": true })),
    }
}

pub async fn start_server(port: u16, cb: Arc<dyn ServerCallbacks>) -> Result<(), String> {
    let app = build_router(cb);
    let addr = format!("127.0.0.1:{}", port);
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .map_err(|e| format!("无法监听 {}: {}", addr, e))?;
    axum::serve(listener, app)
        .await
        .map_err(|e| format!("HTTP 服务异常: {}", e))
}
