use super::windows_dictation_output::DictationTarget;
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::{Duration, Instant};

static EDIT_KEY_ACTIVITY: AtomicU64 = AtomicU64::new(0);
static EDIT_SHORTCUT_ACTIVITY: AtomicU64 = AtomicU64::new(0);
const POLL: Duration = Duration::from_millis(120);
const EDIT_SETTLE: Duration = Duration::from_millis(650);
const LEARN_WINDOW: Duration = Duration::from_secs(12);

#[derive(serde::Serialize)]
pub(crate) struct DictationEdit {
    pub before: String,
    pub after: String,
}

impl DictationEdit {
    pub(crate) fn supports(&self, pattern: &str, replacement: &str) -> bool {
        let is_term = |word: &str| {
            word == word.trim()
                && (2..=32).contains(&word.chars().count())
                && word.chars().any(char::is_alphabetic)
                && !word.chars().any(char::is_control)
        };
        pattern != replacement && is_term(pattern) && is_term(replacement)
            && self.before.match_indices(pattern).any(|(start, original)| {
                self.after.match_indices(replacement).any(|(new_start, revised)| {
                    self.before[..start].trim_end() == self.after[..new_start].trim_end()
                        && self.before[start + original.len()..].trim_start()
                            == self.after[new_start + revised.len()..].trim_start()
                })
            })
    }
}

pub(crate) fn note_edit_key(modifier_shortcut: bool) {
    let activity = if modifier_shortcut { &EDIT_SHORTCUT_ACTIVITY } else { &EDIT_KEY_ACTIVITY };
    activity.fetch_add(1, Ordering::Relaxed);
}

pub(crate) fn observe_correction(
    target: &DictationTarget,
    before: &str,
    inserted: &str,
    session_is_current: impl Fn() -> bool,
) -> Option<DictationEdit> {
    if before.contains(inserted) { return None; }
    let started = Instant::now();
    let original_key_activity = EDIT_KEY_ACTIVITY.load(Ordering::Relaxed);
    let original_shortcut_activity = EDIT_SHORTCUT_ACTIVITY.load(Ordering::Relaxed);
    let mut last_key_activity = original_key_activity;
    let mut last_key_time = started;
    let baseline = loop {
        if !session_is_current() || EDIT_SHORTCUT_ACTIVITY.load(Ordering::Relaxed) != original_shortcut_activity {
            return None;
        }
        let value = target.value_for_learning()?;
        if let Some(start) = value.find(inserted) {
            let end = start + inserted.len();
            if value[end..].contains(inserted) { return None; }
            break (value, start, end);
        }
        if started.elapsed() >= Duration::from_millis(600) { return None; }
        thread::sleep(POLL);
        if EDIT_SHORTCUT_ACTIVITY.load(Ordering::Relaxed) != original_shortcut_activity { return None; }
    };
    let (baseline, start, end) = baseline;
    let mut last_value = baseline.clone();
    let mut last_value_time = Instant::now();
    while started.elapsed() < LEARN_WINDOW && session_is_current() {
        thread::sleep(POLL);
        let current = target.value_for_learning()?;
        let keys = EDIT_KEY_ACTIVITY.load(Ordering::Relaxed);
        if keys != last_key_activity {
            last_key_activity = keys;
            last_key_time = Instant::now();
        }
        if current != last_value {
            last_value = current;
            last_value_time = Instant::now();
        }
        if keys == original_key_activity || last_value == baseline ||
            last_key_time.elapsed() < EDIT_SETTLE || last_value_time.elapsed() < EDIT_SETTLE {
            continue;
        }
        let replacement = last_value.strip_prefix(&baseline[..start])?.strip_suffix(&baseline[end..])?;
        return edit_context(inserted, replacement);
    }
    None
}

fn edit_context(before: &str, after: &str) -> Option<DictationEdit> {
    let start: usize = before.chars().zip(after.chars())
        .take_while(|(a, b)| a == b).map(|(a, _)| a.len_utf8()).sum();
    let common_end: usize = before[start..].chars().rev().zip(after[start..].chars().rev())
        .take_while(|(a, b)| a == b).map(|(a, _)| a.len_utf8()).sum();
    let before_end = before.len() - common_end;
    let after_end = after.len() - common_end;
    let old = &before[start..before_end];
    let new = &after[start..after_end];
    if new.is_empty() || old.chars().count() > 40 || new.chars().count() > 40
        || !old.chars().chain(new.chars()).any(char::is_alphabetic) {
        return None;
    }
    let context_start = before[..start].char_indices().rev().nth(31).map_or(0, |(i, _)| i);
    let tail_bytes: usize = before[before_end..].chars().take(32).map(char::len_utf8).sum();
    Some(DictationEdit {
        before: before[context_start..before_end + tail_bytes].to_owned(),
        after: after[context_start..after_end + tail_bytes].to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::edit_context;

    #[test]
    fn learns_the_full_changed_term_in_mixed_language_and_case_changes() {
        assert!(edit_context("测试Adam.服务。", "测试Atom.服务。").unwrap().supports("Adam", "Atom"));
        assert!(edit_context("使用mock版本", "使用Mock版本").unwrap().supports("mock", "Mock"));
        assert!(edit_context("检查奥特曼组件", "检查 Atom 组件").unwrap().supports("奥特曼", "Atom"));
    }

    #[test]
    fn rejects_output_that_does_not_reproduce_the_observed_edit() {
        assert!(!edit_context("Adam, Mug.", "Atom, Mock.").unwrap().supports("Adam", "Atom"));
        assert!(edit_context("周四 4", "周四 5").is_none());
        assert!(!edit_context("Adam.", "Atom.").unwrap().supports("Adam", "Other"));
    }
}
