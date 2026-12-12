//! Keep all session COM objects on one thread. Dropping the sender ends the
//! lease on stop, error, cancellation or application exit.
use windows::{
    core::Interface,
    Win32::{Media::Audio::*, System::Com::*},
};
use std::{sync::mpsc, thread};

pub struct RecordingFeedback {
    stop: Option<mpsc::Sender<()>>,
    worker: Option<thread::JoinHandle<()>>,
}

impl Drop for RecordingFeedback {
    fn drop(&mut self) {
        self.stop.take();
        if let Some(worker) = self.worker.take() { let _ = worker.join(); }
    }
}

fn active_volumes() -> windows::core::Result<Vec<ISimpleAudioVolume>> {
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let endpoint = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        let manager: IAudioSessionManager2 = endpoint.Activate(CLSCTX_ALL, None)?;
        let sessions = manager.GetSessionEnumerator()?;
        let mut active = Vec::new();
        for index in 0..sessions.GetCount()? {
            let Ok(session) = sessions.GetSession(index) else { continue };
            if session.GetState()? != AudioSessionStateActive { continue; }
            let Ok(control) = session.cast::<IAudioSessionControl2>() else { continue };
            let Ok(pid) = control.GetProcessId() else { continue };
            if pid == 0 || pid == std::process::id() { continue; }
            if let Ok(volume) = session.cast::<ISimpleAudioVolume>() {
                if volume.GetMute().is_ok_and(|m| !m.as_bool()) { active.push(volume); }
            }
        }
        Ok(active)
    }
}

pub fn begin() -> Option<RecordingFeedback> {
    let (stop, wait) = mpsc::channel();
    let worker = thread::Builder::new().name("recording-audio".into()).spawn(move || unsafe {
        if CoInitializeEx(None, COINIT_MULTITHREADED).is_err() { return; }
        let mut muted = active_volumes().unwrap_or_default();
        muted.retain(|s| s.SetMute(true, std::ptr::null()).is_ok());
        let _ = wait.recv();
        for s in muted {
            if s.GetMute().is_ok_and(|m| m.as_bool()) { let _ = s.SetMute(false, std::ptr::null()); }
        }
        CoUninitialize();
    }).ok()?;
    Some(RecordingFeedback { stop: Some(stop), worker: Some(worker) })
}
