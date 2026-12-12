//! Keep a standalone dictation modifier out of application menus. When another
//! key makes it an ordinary chord, replay Alt-down plus that key in one batch.
use super::{NativeHotkeyBinding, NativeHotkeyEvent, NativeHotkeyGesture, NativeHotkeyTrigger};
use std::collections::HashSet;
use std::sync::{atomic::Ordering, Arc};
use tauri_plugin_global_shortcut::ShortcutState;

pub(super) const RIGHT_ALT: u32 = 0xA5;
const SPACE: u32 = 0x20;
const LEFT_SHIFT: u32 = 0xA0;

#[derive(Default)]
pub(super) struct Decision {
    pub consume: bool,
    pub replay_alt: bool,
    pub events: Vec<NativeHotkeyEvent>,
}

struct Active {
    trigger: NativeHotkeyTrigger,
    gesture: Arc<NativeHotkeyGesture>,
}

pub(super) struct WindowsKeys {
    bindings: Vec<NativeHotkeyBinding>,
    pressed: HashSet<u32>,
    consumed: HashSet<u32>,
    candidate: bool,
    alt_suppressed: bool,
    alt_replayed: bool,
    active: Option<Active>,
}

impl WindowsKeys {
    pub fn new(bindings: Vec<NativeHotkeyBinding>) -> Self {
        Self { bindings, pressed: HashSet::new(), consumed: HashSet::new(), candidate: false, alt_suppressed: false, alt_replayed: false, active: None }
    }

    fn matches(&self, trigger: NativeHotkeyTrigger) -> bool {
        self.bindings.iter().any(|binding| binding.trigger == trigger)
    }

    fn emit(&self, active: &Active, pressed: bool, cancel: bool, result: &mut Decision) {
        if !pressed { active.gesture.released.store(true, Ordering::SeqCst); }
        for binding in &self.bindings {
            if binding.trigger == active.trigger {
                result.events.push(NativeHotkeyEvent {
                    role: binding.role, index: binding.index,
                    state: if pressed { ShortcutState::Pressed } else { ShortcutState::Released },
                    cancel, gesture: Some(Arc::clone(&active.gesture)),
                });
            }
        }
    }

    fn activate(&mut self, trigger: NativeHotkeyTrigger, result: &mut Decision) {
        let active = Active { trigger, gesture: Arc::new(NativeHotkeyGesture::default()) };
        self.emit(&active, true, false, result);
        self.active = Some(active);
    }

    fn cancel(&mut self, result: &mut Decision) {
        self.candidate = false;
        if let Some(active) = self.active.take() {
            // Set this in the hook before queued asynchronous startup can run.
            active.gesture.cancelled.store(true, Ordering::SeqCst);
            self.emit(&active, false, true, result);
        }
    }

    fn exact_combo(&self) -> Option<(NativeHotkeyTrigger, u32)> {
        if self.pressed.len() != 2 || !self.pressed.contains(&RIGHT_ALT) { return None; }
        [(NativeHotkeyTrigger::RightAltSpace, SPACE), (NativeHotkeyTrigger::RightAltLeftShift, LEFT_SHIFT), (NativeHotkeyTrigger::RightAltRightShift, 0xA1)]
            .into_iter().find(|(trigger, key)| self.matches(*trigger) && self.pressed.contains(key))
    }

    pub fn reconcile_released_keys(&mut self, mut is_down: impl FnMut(u32) -> bool) {
        let owns_alt = self.alt_suppressed && !self.alt_replayed;
        // Windows does not report a key as down when this hook suppressed its
        // press. Keep owning those releases until the gesture ends or is reset.
        self.pressed.retain(|&key| {
            (key == RIGHT_ALT && owns_alt) || self.consumed.contains(&key) || is_down(key)
        });
    }

    pub fn reset_after_pause(&mut self) -> Vec<NativeHotkeyEvent> {
        let mut result = Decision::default();
        self.cancel(&mut result);
        self.pressed.clear();
        self.consumed.clear();
        self.alt_suppressed = false;
        self.alt_replayed = false;
        result.events
    }

    /// `already_down` snapshots modifiers on the first Right Alt edge, even
    /// when the hook did not observe their down events.
    pub fn edge(&mut self, key: u32, down: bool, already_down: &[u32]) -> Decision {
        let mut result = Decision::default();
        if down {
            if !self.pressed.insert(key) {
                result.consume = self.consumed.contains(&key)
                    || (key == RIGHT_ALT && self.alt_suppressed && !self.alt_replayed);
                return result;
            }
            if key == 0x56 && self.pressed.len() == 3 && self.pressed.contains(&0xA2) && self.pressed.contains(&0xA1) {
                self.consumed.insert(key);
                result.consume = true;
                result.events.push(NativeHotkeyEvent {
                    role: crate::hotkey::HotkeyRole::PasteLast, index: 0, state: ShortcutState::Pressed,
                    cancel: false, gesture: None,
                });
                return result;
            }
            if key == RIGHT_ALT {
                self.alt_suppressed = false;
                self.alt_replayed = false;
                // Reconcile modifier aliases with the OS while keeping ordinary
                // keys observed by this monitor until their corresponding up.
                self.pressed.retain(|key| !matches!(*key, 0x10..=0x12 | 0x5B..=0x5C | 0xA0..=0xA5));
                self.pressed.insert(RIGHT_ALT);
                self.pressed.extend(already_down.iter().copied().filter(|key| *key != RIGHT_ALT));
                self.candidate = self.pressed.len() == 1;
                if let Some((trigger, _)) = self.exact_combo() {
                    self.candidate = true;
                    self.activate(trigger, &mut result);
                } else if self.candidate && self.matches(NativeHotkeyTrigger::RightAlt) {
                    self.activate(NativeHotkeyTrigger::RightAlt, &mut result);
                }
                self.alt_suppressed = self.candidate;
                result.consume = self.alt_suppressed;
            } else if self.pressed.contains(&RIGHT_ALT) {
                if self.candidate {
                    if let Some((trigger, combo_key)) = self.exact_combo() {
                        self.consumed.insert(combo_key);
                        result.consume = true;
                        // Upgrade the running capture in place so the first syllable survives.
                        if let Some(mut active) = self.active.take() {
                            active.trigger = trigger;
                            self.emit(&active, true, false, &mut result);
                            self.active = Some(active);
                        } else { self.activate(trigger, &mut result); }
                    } else { self.relay_ordinary_key(&mut result); }
                } else { self.relay_ordinary_key(&mut result); }
            }
        } else {
            let was_down = self.pressed.remove(&key);
            result.consume = self.consumed.remove(&key);
            if !was_down { return result; }
            if key == RIGHT_ALT {
                result.consume = self.alt_suppressed && !self.alt_replayed;
                if self.candidate && self.active.is_none() && self.matches(NativeHotkeyTrigger::RightAlt) {
                    self.activate(NativeHotkeyTrigger::RightAlt, &mut result);
                }
                if let Some(active) = self.active.take() { self.emit(&active, false, false, &mut result); }
                self.candidate = false;
                self.alt_suppressed = false;
                self.alt_replayed = false;
            } else if self.active.as_ref().is_some_and(|active| active.trigger.combo_key().is_some()) {
                if let Some(active) = self.active.take() { self.emit(&active, false, false, &mut result); }
                // A completed configured chord must not fall back to bare Alt.
                self.candidate = false;
            }
        }
        result
    }

    fn relay_ordinary_key(&mut self, result: &mut Decision) {
        self.cancel(result);
        if self.alt_suppressed && !self.alt_replayed {
            self.alt_replayed = true;
            result.replay_alt = true;
            result.consume = true;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn keys(triggers: &[NativeHotkeyTrigger]) -> WindowsKeys {
        WindowsKeys::new(triggers.iter().enumerate().map(|(index, trigger)| NativeHotkeyBinding {
            role: crate::hotkey::HotkeyRole::Dictation, index, trigger: *trigger,
        }).collect())
    }
    #[test]
    fn paste_last_uses_only_left_control_and_right_shift() {
        for shift in [0xA0, 0xA1] {
            let mut keys = keys(&[NativeHotkeyTrigger::RightAlt]);
            keys.edge(0xA2, true, &[]);
            keys.edge(shift, true, &[]);
            let result = keys.edge(0x56, true, &[]);
            assert_eq!(result.consume, shift == 0xA1);
            assert_eq!(keys.edge(0x56, false, &[]).consume, shift == 0xA1);
        }
    }

    #[test]
    fn bare_alt_is_owned_in_pairs_without_repeat_actions_or_menu_activation() {
        let mut keys = keys(&[NativeHotkeyTrigger::RightAlt]);
        let down = keys.edge(RIGHT_ALT, true, &[]);
        assert!(down.consume);
        assert_eq!(down.events.len(), 1);
        for _ in 0..4 { let repeat = keys.edge(RIGHT_ALT, true, &[]); assert!(repeat.consume); assert!(repeat.events.is_empty()); }
        let up = keys.edge(RIGHT_ALT, false, &[]);
        assert!(up.consume);
        assert!(!up.replay_alt);
        assert_eq!(up.events[0].state, ShortcutState::Released);
    }
    #[test]
    fn every_other_key_before_alt_disqualifies_bare_dictation() {
        for other in [0x11, 0xA2, 0xA3, 0xA0, 0xA1, 0x5B, 0x5C, 0xA4, 0x41, SPACE, 1] {
            let mut keys = keys(&[NativeHotkeyTrigger::RightAlt]);
            let down = keys.edge(RIGHT_ALT, true, &[other]);
            assert!(!down.consume); assert!(down.events.is_empty(), "other={other}");
            let up = keys.edge(RIGHT_ALT, false, &[]);
            assert!(!up.consume); assert!(up.events.is_empty());
        }
    }
    #[test]
    fn missed_unrelated_key_release_does_not_block_the_next_right_alt() {
        let mut keys = keys(&[NativeHotkeyTrigger::RightAlt]);
        let other = 0x41;
        keys.edge(other, true, &[]);
        keys.reconcile_released_keys(|key| key == other);
        assert!(keys.edge(RIGHT_ALT, true, &[]).events.is_empty());
        keys.edge(RIGHT_ALT, false, &[]);

        // Windows has the release even though the hook never received it.
        keys.reconcile_released_keys(|_| false);
        let down = keys.edge(RIGHT_ALT, true, &[]);
        assert!(down.consume);
        assert_eq!(down.events.len(), 1);
        keys.reconcile_released_keys(|_| false);
        assert!(keys.edge(RIGHT_ALT, true, &[]).events.is_empty());
        assert_eq!(keys.edge(RIGHT_ALT, false, &[]).events[0].state, ShortcutState::Released);
    }

    #[test]
    fn reset_after_pause_releases_a_cancelled_gesture_and_allows_a_new_one() {
        let mut keys = keys(&[NativeHotkeyTrigger::RightAlt, NativeHotkeyTrigger::RightAltSpace]);
        keys.edge(RIGHT_ALT, true, &[]);
        let down = keys.edge(SPACE, true, &[]);
        let gesture = down.events[0].gesture.as_ref().unwrap();
        keys.reconcile_released_keys(|_| false);
        assert_eq!(keys.reset_after_pause().len(), 1);
        assert!(gesture.cancelled.load(Ordering::SeqCst));
        let next = keys.edge(RIGHT_ALT, true, &[]);
        assert!(next.consume);
        assert_eq!(keys.edge(RIGHT_ALT, false, &[]).events.len(), 1);
    }
    #[test]
    fn alt_then_wrong_key_cancels_pending_start_and_replays_the_complete_chord() {
        let mut keys = keys(&[NativeHotkeyTrigger::RightAlt]);
        let down = keys.edge(RIGHT_ALT, true, &[]);
        let guard = down.events[0].gesture.as_ref().unwrap();
        let wrong = keys.edge(0x41, true, &[]);
        assert!(wrong.consume); assert!(wrong.replay_alt); assert!(wrong.events[0].cancel);
        assert!(guard.cancelled.load(Ordering::SeqCst));
        assert!(!keys.edge(0x41, false, &[]).consume);
        let up = keys.edge(RIGHT_ALT, false, &[]);
        assert!(!up.consume); assert!(!up.replay_alt); assert!(up.events.is_empty());
        assert_eq!(keys.edge(RIGHT_ALT, true, &[]).events.len(), 1);
    }
    #[test]
    fn only_the_configured_combo_key_is_consumed_even_if_alt_releases_first() {
        let mut keys = keys(&[NativeHotkeyTrigger::RightAlt, NativeHotkeyTrigger::RightAltSpace]);
        let base = keys.edge(RIGHT_ALT, true, &[]);
        let space = keys.edge(SPACE, true, &[]);
        assert!(Arc::ptr_eq(base.events[0].gesture.as_ref().unwrap(), space.events[0].gesture.as_ref().unwrap()));
        assert!(space.consume); assert_eq!(space.events.len(), 1);
        let up = keys.edge(RIGHT_ALT, false, &[]);
        assert!(up.consume); assert_eq!(up.events.len(), 1);
        assert!(keys.edge(SPACE, false, &[]).consume);
    }
    #[test]
    fn wrong_third_key_cancels_combo_but_preserves_its_owned_release() {
        let mut keys = keys(&[NativeHotkeyTrigger::RightAltSpace]);
        keys.edge(RIGHT_ALT, true, &[]);
        assert!(keys.edge(SPACE, true, &[]).consume);
        let wrong = keys.edge(0x41, true, &[]);
        assert!(wrong.consume); assert!(wrong.replay_alt); assert!(wrong.events[0].cancel);
        assert!(keys.edge(SPACE, false, &[]).consume);
        assert!(keys.edge(RIGHT_ALT, false, &[]).events.is_empty());
    }
    #[test]
    fn releasing_combo_key_first_keeps_alt_owned_until_it_is_released() {
        let mut keys = keys(&[NativeHotkeyTrigger::RightAlt, NativeHotkeyTrigger::RightAltSpace]);
        keys.edge(RIGHT_ALT, true, &[]);
        keys.edge(SPACE, true, &[]);
        let space_up = keys.edge(SPACE, false, &[]);
        assert!(space_up.consume); assert!(!space_up.replay_alt);
        let alt_up = keys.edge(RIGHT_ALT, false, &[]);
        assert!(alt_up.consume); assert!(!alt_up.replay_alt);
        assert!(alt_up.events.is_empty(), "completed combo fired the bare binding");
    }
}
