use async_trait::async_trait;
use serde::Deserialize;
use std::time::Duration;
use super::{SttConfig, SttProvider, TranscriptEvent, whisper_compat::WhisperCompatProvider};
use crate::{error::AppError, local_runtime};

static SPEECH_SESSION_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Default)]
pub struct SenseVoiceProvider {
    audio: Vec<u8>,
    language: String,
    session: Option<SpeechSession>,
    dictionary: super::dictation_dictionary::DictationDictionary,
}

struct SpeechSession {
    client: reqwest::Client,
    connection: local_runtime::Connection,
    id: String,
    samples: usize,
    revision: u32,
    interval: tokio::time::Interval,
    finished: bool,
    session_guard: Option<tokio::sync::MutexGuard<'static, ()>>,
}

#[derive(Deserialize)]
struct SpeechSegment {
    id: usize,
    text: String,
}

#[derive(Deserialize)]
struct SpeechSnapshot {
    revision: u32,
    state: String,
    sealed: Vec<SpeechSegment>,
    partial: Option<SpeechSegment>,
    error: Option<String>,
}

async fn wait_for_speech_cache() -> Result<(), AppError> {
    tokio::time::timeout(Duration::from_secs(8), async {
        loop {
            let status = local_runtime::request(reqwest::Method::GET, "/status", None)
                .await
                .map_err(AppError::Config)?;
            match status["speech"]["phase"].as_str() {
                Some("ready" | "standby" | "waking") => return Ok(()),
                Some("checking") => tokio::time::sleep(Duration::from_millis(50)).await,
                Some("downloading" | "loading") => {
                    return Err(AppError::Config("本地语音模型正在准备，完成后即可听写".into()));
                }
                Some("failed") => {
                    return Err(AppError::Config(
                        status["speech"]["message"].as_str().unwrap_or("本地语音模型校验失败").into(),
                    ));
                }
                _ => return Err(AppError::Config("请先在本地模型页面准备 SenseVoice 识别模型".into())),
            }
        }
    })
    .await
    .map_err(|_| AppError::Config("本地语音模型仍在校验，请稍后再试".into()))?
}

impl SpeechSession {
    async fn open(language: &str) -> Result<Self, AppError> {
        Self::open_at(local_runtime::connection().await?, language).await
    }

    async fn open_at(connection: local_runtime::Connection, language: &str) -> Result<Self, AppError> {
        let mut interval = tokio::time::interval(Duration::from_millis(45));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let session = Self {
            client: reqwest::Client::builder().no_proxy().timeout(Duration::from_secs(3)).build()?,
            connection,
            id: uuid::Uuid::new_v4().to_string(),
            samples: 0,
            revision: 0,
            interval,
            finished: false,
            session_guard: Some(SPEECH_SESSION_LOCK.lock().await),
        };
        let language = language.to_owned();
        // Let the start request settle even if the microphone setup is cancelled.
        // The task then drops the abandoned session and sends its cancel in order.
        tokio::spawn(async move {
            session.request::<serde_json::Value>(
                reqwest::Method::POST, "start", &[("language", &language)], None,
            ).await?;
            Ok(session)
        })
        .await
        .map_err(|error| AppError::Network(format!("SenseVoice startup task failed: {error}")))?
    }

    async fn request<T: serde::de::DeserializeOwned>(
        &self, method: reqwest::Method, operation: &str, extra: &[(&str, &str)], body: Option<Vec<u8>>,
    ) -> Result<T, AppError> {
        let url = format!("{}/dictation/{}", self.connection.url, operation);
        let mut pending = self.client.request(method, url)
            .bearer_auth(&self.connection.token).query(&[("id", self.id.as_str())]).query(extra);
        if let Some(body) = body {
            pending = pending.header("content-type", "application/octet-stream").body(body);
        }
        let response = pending.send().await?;
        if !response.status().is_success() {
            let value: serde_json::Value = response.json().await?;
            return Err(AppError::Config(value["error"].as_str().unwrap_or("SenseVoice recognition failed").into()));
        }
        Ok(response.json().await?)
    }

    async fn audio(&mut self, chunk: &[u8]) -> Result<(), AppError> {
        let response: serde_json::Value = self.request(
            reqwest::Method::POST, "audio", &[("offset", &self.samples.to_string())],
            Some(chunk.to_vec()),
        ).await?;
        self.samples += chunk.len() / 2;
        if response["samples"].as_u64() != Some(self.samples as u64) {
            return Err(AppError::Config("SenseVoice audio acknowledgement does not match the microphone".into()));
        }
        Ok(())
    }

    async fn result(&self) -> Result<SpeechSnapshot, AppError> {
        let state: SpeechSnapshot = self.request(reqwest::Method::GET, "result", &[], None).await?;
        if state.state == "failed" {
            return Err(AppError::Config(state.error.unwrap_or_else(|| "Local dictation failed".into())));
        }
        Ok(state)
    }

    async fn preview(&mut self, dictionary: &super::dictation_dictionary::DictationDictionary) -> Result<TranscriptEvent, AppError> {
        loop {
            self.interval.tick().await;
            let state = self.result().await?;
            if state.revision <= self.revision { continue; }
            let current = state.partial
                .filter(|segment| segment.id == state.sealed.len())
                .map(|segment| dictionary.apply(&segment.text)).unwrap_or_default();
            self.revision = state.revision;
            return Ok(TranscriptEvent::DictationPreview {
                revision: state.revision,
                stable: state.sealed.into_iter().map(|segment| dictionary.apply(&segment.text)).collect(),
                current,
            });
        }
    }

    async fn finish(&mut self, dictionary: &super::dictation_dictionary::DictationDictionary) -> Result<Vec<String>, AppError> {
        let ack: serde_json::Value = self.request(
            reqwest::Method::POST, "finish", &[("samples", &self.samples.to_string())], None,
        ).await?;
        if ack["samples"].as_u64() != Some(self.samples as u64) {
            return Err(AppError::Config("SenseVoice did not receive the complete recording".into()));
        }
        let sections = tokio::time::timeout(Duration::from_secs(8), async {
            loop {
                let state = self.result().await?;
                if state.state == "finished" {
                    return Ok::<_, AppError>(state.sealed.into_iter().map(|segment| dictionary.apply(&segment.text)).collect());
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
        }).await.map_err(|_| AppError::Config("Local dictation timed out".into()))??;
        self.finished = true;
        Ok(sections)
    }
}

impl Drop for SpeechSession {
    fn drop(&mut self) {
        if self.finished { return; }
        let Ok(runtime) = tokio::runtime::Handle::try_current() else { return; };
        let target = format!("{}/dictation/cancel", self.connection.url);
        let client = self.client.clone();
        let id = self.id.clone();
        let token = self.connection.token.clone();
        let session_guard = self.session_guard.take();
        runtime.spawn(async move {
            // The runtime waits for a cancelled worker when it receives the next start.
            // Keep the guard until it has received this cancellation.
            let _session_guard = session_guard;
            let _ = client.post(target).query(&[("id", id)]).bearer_auth(token).send().await;
        });
    }
}

pub(crate) fn join_sections(sections: impl IntoIterator<Item = String>) -> String {
    let alphanumeric = |character: char| character.is_ascii_alphanumeric() || character == '_';
    let mut text = String::new();
    for section in sections {
        let next = section.trim();
        if text.ends_with(alphanumeric) && next.starts_with(alphanumeric) { text.push(' '); }
        text.push_str(next);
    }
    text
}
#[async_trait]
impl SttProvider for SenseVoiceProvider {
    fn set_dictation_dictionary(&mut self, dictionary: super::dictation_dictionary::DictationDictionary) {
        self.dictionary = dictionary;
    }
    async fn connect(&mut self, config: &SttConfig) -> Result<(), AppError> {
        if config.sample_rate != 16000 { return Err(AppError::Config("SenseVoice requires 16 kHz PCM input".into())); }
        wait_for_speech_cache().await?;
        self.audio.clear();
        self.language = config.language.as_deref().filter(|s| *s != "multi").unwrap_or("auto").to_string();
        if cfg!(windows) {
            self.session = Some(SpeechSession::open(&self.language).await?);
        }
        Ok(())
    }
    async fn send_audio(&mut self, chunk: &[u8]) -> Result<(), AppError> {
        if let Some(session) = self.session.as_mut() { return session.audio(chunk).await; }
        if self.audio.len() + chunk.len() + 44 > 4 * 1024 * 1024 { return Err(AppError::Config("录音已达到本地 SenseVoice 的原始大小限制".into())); }
        self.audio.extend_from_slice(chunk); Ok(())
    }
    async fn recv_transcript(&mut self) -> Result<Option<TranscriptEvent>, AppError> {
        match self.session.as_mut() {
            Some(session) => session.preview(&self.dictionary).await.map(Some),
            None => std::future::pending().await,
        }
    }
    async fn disconnect(&mut self) -> Result<Option<String>, AppError> {
        if let Some(session) = self.session.as_mut() {
            let sections = session.finish(&self.dictionary).await?;
            let text = join_sections(sections);
            return Ok(if text.is_empty() { None } else { Some(text) });
        }
        if self.audio.is_empty() { return Ok(None); }
        let wav = WhisperCompatProvider::build_wav(&std::mem::take(&mut self.audio), 16000);
        let connection = local_runtime::connection().await?;
        let url = format!("{}/transcribe?language={}", connection.url, self.language);
        let response = reqwest::Client::builder().no_proxy().build()?.post(url)
            .bearer_auth(connection.token).header("content-type", "audio/wav")
            .body(wav).timeout(std::time::Duration::from_secs(125)).send().await?;
        let success = response.status().is_success();
        let value: serde_json::Value = response.json().await?;
        if !success { return Err(AppError::Config(value["error"].as_str().unwrap_or("SenseVoice recognition failed").into())); }
        let text = value["text"].as_str().unwrap_or("").trim().to_string();
        Ok(if text.is_empty() { None } else { Some(text) })
    }
    fn recording_limit_override_seconds(&self) -> Option<u32> { Some((4 * 1024 * 1024 - 44) / 32000) }
    fn name(&self) -> &str { "sensevoice-local" }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::{TcpListener, TcpStream};

    async fn receive_request(listener: &TcpListener) -> (TcpStream, String) {
        let (stream, _) = tokio::time::timeout(Duration::from_secs(2), listener.accept())
            .await
            .expect("timed out waiting for the runtime request")
            .unwrap();
        let mut stream = BufReader::new(stream);
        let mut request = String::new();
        stream.read_line(&mut request).await.unwrap();
        loop {
            let mut header = String::new();
            if stream.read_line(&mut header).await.unwrap() == 0 || header == "\r\n" {
                break;
            }
        }
        (stream.into_inner(), request)
    }

    async fn acknowledge(stream: &mut TcpStream) {
        stream
            .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
            .await
            .unwrap();
        stream.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn retry_waits_for_an_abandoned_start_and_its_cancellation() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let connection = local_runtime::Connection {
            url: format!("http://{}", listener.local_addr().unwrap()),
            token: "test-token".into(),
        };
        let first_connection = connection.clone();
        let first = tokio::spawn(async move { SpeechSession::open_at(first_connection, "en").await });
        let (mut first_stream, first_request) = receive_request(&listener).await;
        let first_id = first_request
            .strip_prefix("POST /dictation/start?id=")
            .unwrap()
            .split('&')
            .next()
            .unwrap();

        first.abort();
        assert!(matches!(first.await, Err(error) if error.is_cancelled()));
        let second = tokio::spawn(async move { SpeechSession::open_at(connection, "en").await });
        acknowledge(&mut first_stream).await;
        let (mut cancel_stream, cancel_request) = receive_request(&listener).await;
        assert!(cancel_request.starts_with(&format!("POST /dictation/cancel?id={first_id} ")));
        assert!(tokio::time::timeout(Duration::from_millis(50), listener.accept()).await.is_err());

        acknowledge(&mut cancel_stream).await;
        let (mut second_stream, second_request) = receive_request(&listener).await;
        assert!(second_request.starts_with("POST /dictation/start?id="));
        assert!(!second_request.contains(first_id));
        acknowledge(&mut second_stream).await;
        let mut session = second.await.unwrap().unwrap();
        session.finished = true;
    }

    #[tokio::test]
    async fn oversize_audio_is_rejected_without_discarding_the_previous_recording() {
        let mut provider = SenseVoiceProvider::default();
        provider.send_audio(&[0, 0]).await.unwrap();
        assert!(provider.send_audio(&vec![0; 4 * 1024 * 1024]).await.is_err());
        assert_eq!(provider.audio, vec![0, 0]);
    }
    #[test]
    fn local_providers_do_not_require_paid_api_credentials() {
        assert!(!crate::stt::config::stt_provider_requires_api_key("sensevoice-local"));

    }
}
