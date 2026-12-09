//! Desktop bridge for WebView microphone capture.
use super::capture::{CaptureStartupNotifier, CaptureState};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock, atomic::{AtomicBool, Ordering}};
use tauri::{Emitter, Manager};
use tokio::sync::mpsc;
use base64::Engine;

struct Session {
    app: tauri::AppHandle,
    audio: mpsc::Sender<Vec<u8>>,
    ready: CaptureStartupNotifier,
    volume: Arc<Mutex<f32>>,
    state: Arc<Mutex<CaptureState>>,
    next_sample: u32,
    next_sequence: u32,
}

impl Session {
    fn mark_recording(&mut self) {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if *state == CaptureState::Starting {
            *state = CaptureState::Recording;
            self.ready.ready(crate::recording_deadline::CaptureReadyAt::now());
        }
    }
}

static READY: AtomicBool = AtomicBool::new(false);
static SESSIONS: OnceLock<Mutex<HashMap<String, Session>>> = OnceLock::new();
fn sessions() -> &'static Mutex<HashMap<String, Session>> { SESSIONS.get_or_init(|| Mutex::new(HashMap::new())) }
#[cfg(target_os = "windows")]
pub(crate) fn has_active_session() -> bool {
    sessions().lock().map(|sessions| !sessions.is_empty()).unwrap_or(false)
}
fn require_host(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" { Ok(()) } else { Err("Microphone host must be the main window".into()) }
}

pub(super) fn register(app: &tauri::AppHandle, audio: mpsc::Sender<Vec<u8>>, ready: CaptureStartupNotifier, volume: Arc<Mutex<f32>>, state: Arc<Mutex<CaptureState>>) -> anyhow::Result<String> {
    if !READY.load(Ordering::Acquire) { anyhow::bail!("麦克风正在准备，请稍后再按一次右 Alt"); }
    let id = uuid::Uuid::new_v4().to_string();
    sessions().lock().unwrap_or_else(|e|e.into_inner()).insert(id.clone(), Session { app:app.clone(), audio, ready, volume, state, next_sample: 0, next_sequence: 0 });
    if let Err(error) = app.emit_to("main", "speech:capture", serde_json::json!({"id":id,"action":"start","pcm":cfg!(windows)})) {
        sessions().lock().unwrap_or_else(|e|e.into_inner()).remove(&id);
        return Err(error.into());
    }
    Ok(id)
}

pub(crate) fn finish(id: &str, cancel: bool) {
    let app = {
        let mut sessions = sessions().lock().unwrap_or_else(|e|e.into_inner());
        if cancel { sessions.remove(id).map(|mut session| { session.ready.failed("Recording cancelled".into()); session.app }) }
        else { sessions.get(id).map(|session|session.app.clone()) }
    };
    if let Some(app) = app { let _ = app.emit_to("main", "speech:capture", serde_json::json!({"id":id,"action":if cancel {"cancel"} else {"stop"},"maxSeconds":(4*1024*1024-44)/32000})); }
}

#[tauri::command]
pub fn speech_capture_host_ready(window: tauri::WebviewWindow) -> Result<(),String> {
    require_host(&window)?;
    READY.store(true, Ordering::Release);
    Ok(())
}
#[tauri::command]
pub fn speech_capture_ready(window: tauri::WebviewWindow, id: String) -> Result<(),String> {
    require_host(&window)?;
    if cfg!(windows) {
        return Err("Windows microphone readiness requires captured PCM".into());
    }
    if let Some(session) = sessions().lock().unwrap_or_else(|e|e.into_inner()).get_mut(&id) {
        session.mark_recording();
    }
    Ok(())
}
#[tauri::command]
pub fn speech_capture_volume(window: tauri::WebviewWindow, id: String, volume: f32) -> Result<(),String> {
    require_host(&window)?;
    if let Some(session) = sessions().lock().unwrap_or_else(|e|e.into_inner()).get(&id) {
        *session.volume.lock().unwrap_or_else(|e|e.into_inner()) = if volume.is_finite() { volume.clamp(0.0,1.0) } else {0.0};
    }
    Ok(())
}
fn decode_pcm(encoded: &str) -> Result<Vec<u8>,String> {
    if encoded.len() > (4*1024*1024+2)/3*4 { return Err("Recording exceeds the speech audio limit".into()); }
    let wav = base64::engine::general_purpose::STANDARD.decode(encoded).map_err(|e|e.to_string())?;
    if wav.len() < 44 || wav.len() > 4*1024*1024 || &wav[..4] != b"RIFF" || &wav[8..16] != b"WAVEfmt " || &wav[36..40] != b"data" || wav[20..36] != [1,0,1,0,128,62,0,0,0,125,0,0,2,0,16,0] || (wav.len()-44)%2 != 0 {
        return Err("Invalid canonical PCM WAV".into());
    }
    Ok(wav[44..].to_vec())
}
#[tauri::command]
pub async fn speech_capture_complete(window: tauri::WebviewWindow, id: String, wav_base64: String) -> Result<(),String> {
    require_host(&window)?;
    if cfg!(windows) { return Err("Windows dictation requires continuous PCM".into()); }
    let pcm = decode_pcm(&wav_base64)?;
    let session = sessions().lock().unwrap_or_else(|e|e.into_inner()).remove(&id);
    if let Some(session) = session { let _ = session.audio.send(pcm).await; }
    Ok(())
}
const PCM_LIMIT: u32 = 131 * 16000;

#[tauri::command]
pub fn speech_capture_pcm(
    window: tauri::WebviewWindow, id: String, sequence: u32, offset: u32, audio_base64: String,
) -> Result<(), String> {
    require_host(&window)?;
    let mut active = sessions().lock().unwrap_or_else(|e| e.into_inner());
    let Some(session) = active.get_mut(&id) else { return Ok(()); };
    if !cfg!(windows) || audio_base64.len() > 2140 || sequence != session.next_sequence || offset != session.next_sample {
        return Err("Invalid microphone PCM sequence".into());
    }
    let pcm = base64::engine::general_purpose::STANDARD.decode(audio_base64).map_err(|error| error.to_string())?;
    if pcm.is_empty() || pcm.len() % 2 != 0 || pcm.len() > 1600 || offset + pcm.len() as u32 / 2 > PCM_LIMIT {
        return Err("Invalid microphone PCM size".into());
    }
    let samples = pcm.len() as u32 / 2;
    session.audio.try_send(pcm).map_err(|_| "Microphone PCM queue exceeded its limit".to_owned())?;
    if sequence == 0 {
        session.mark_recording();
    }
    session.next_sample += samples;
    session.next_sequence += 1;
    Ok(())
}

#[tauri::command]
pub fn speech_capture_end(window: tauri::WebviewWindow, id: String, samples: u32) -> Result<(), String> {
    require_host(&window)?;
    let mut active = sessions().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(session) = active.get(&id) {
        if !cfg!(windows) || session.next_sample != samples {
            return Err("Incomplete microphone audio".into());
        }
        active.remove(&id);
    }
    Ok(())
}
#[tauri::command]
pub async fn speech_capture_failed(window: tauri::WebviewWindow, id: String, error: String) -> Result<(),String> {
    require_host(&window)?;
    let session = sessions().lock().unwrap_or_else(|e|e.into_inner()).remove(&id);
    if let Some(mut session) = session {
        session.ready.failed(error.clone());
        if let Some(pipeline) = session.app.try_state::<crate::pipeline::PipelineHandle>() {
            if pipeline.abort_capture_session(&id).await {
                let _ = session.app.emit("pipeline:error", crate::error::UserError {code:"audio_capture_failed".into(),details:Some(error),retry_count:0});
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wav_round_trip_preserves_every_sample_and_header() {
        let pcm=vec![0,0,255,127,0,128,123,1];
        let wav=crate::stt::whisper_compat::WhisperCompatProvider::build_wav(&pcm,16000);
        let extracted=decode_pcm(&base64::engine::general_purpose::STANDARD.encode(&wav)).unwrap();
        assert_eq!(extracted,pcm);
        assert_eq!(crate::stt::whisper_compat::WhisperCompatProvider::build_wav(&extracted,16000),wav);
        assert!(decode_pcm("invalid").is_err());
    }
}
