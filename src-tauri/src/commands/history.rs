use crate::storage;

#[tauri::command]
pub async fn get_history(
    state: tauri::State<'_, storage::HistoryStore>,
    limit: u32,
    offset: u32,
) -> Result<Vec<storage::HistoryEntry>, String> {
    state.list(limit, offset).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_history_entry(
    state: tauri::State<'_, storage::HistoryStore>,
    id: i64,
) -> Result<(), String> {
    state.remove_entry(id).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn clear_history(state: tauri::State<'_, storage::HistoryStore>) -> Result<(), String> {
    state.clear().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn history_usage(state: tauri::State<'_, storage::HistoryStore>) -> Result<serde_json::Value, String> {
    state.usage().map_err(|e| e.to_string())
}

fn wav(state: &storage::HistoryStore, id: i64) -> Result<Vec<u8>, String> {
    let pcm = state.recording(id).map_err(|_| "录音不可用")?;
    Ok(crate::stt::whisper_compat::WhisperCompatProvider::build_wav(&pcm, 16000))
}

#[tauri::command]
pub fn history_audio(state: tauri::State<'_, storage::HistoryStore>, id: i64) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(wav(&state, id)?))
}

#[tauri::command]
pub fn download_recording(app: tauri::AppHandle, state: tauri::State<'_, storage::HistoryStore>, id: i64) -> Result<String, String> {
    use tauri::Manager;
    use std::io::Write;
    let bytes = wav(&state, id)?;
    let path = app.path().download_dir().map_err(|e| e.to_string())?.join(
        format!("Easy-Type-{}-{}.wav", id, chrono::Local::now().format("%Y%m%d-%H%M%S")));
    let mut file = std::fs::File::create_new(&path).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[tauri::command]
pub async fn retry_recording(state: tauri::State<'_, storage::HistoryStore>,
    config: tauri::State<'_, storage::ConfigManager>, id: i64) -> Result<String, String> {
    let bytes = wav(&state, id)?;
    let config = config.load().await.map_err(|e| e.to_string())?;
    let language = match config.stt_language.as_str() {
        "zh" | "en" | "yue" | "ja" | "ko" => config.stt_language.as_str(),
        _ => "auto",
    };
    let runtime = crate::local_runtime::connection().await.map_err(|e| e.to_string())?;
    let response = reqwest::Client::builder().no_proxy().build().map_err(|e| e.to_string())?
        .post(format!("{}/transcribe?language={language}", runtime.url)).bearer_auth(runtime.token)
        .header("content-type", "audio/wav").timeout(std::time::Duration::from_secs(125))
        .body(bytes).send().await.map_err(|e| e.to_string())?;
    if !response.status().is_success() { return Err("请等当前录音结束并确认本地语音模型可用".into()); }
    let value: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
    value["text"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned)
        .ok_or_else(|| "未识别到语音".to_string())
}
