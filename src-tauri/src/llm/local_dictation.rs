//! Chinese baseline from joeyzenghuan/OpenTypeless, pinned in runtime provenance.
use super::PolishRequest;
use crate::voice_intent::VoiceIntentKind;

pub const CHINESE_PROMPT: &str = include_str!("prompts/opentypeless.zh.txt");

pub fn applies(provider: &str, request: &PolishRequest) -> bool {
    provider == "lfm-local"
        && request.voice_intent.kind == VoiceIntentKind::DictateInsert
        && !request.translate_enabled
        && !request.selected_text.as_ref().is_some_and(|text| !text.trim().is_empty())
}

pub fn messages(request: &PolishRequest) -> Vec<serde_json::Value> {
    let mut prompt = CHINESE_PROMPT.trim().to_string();
    if !request.dictionary.is_empty() {
        prompt.push_str("\n\n用户词典：以下名称和术语使用指定写法：");
        for term in request.dictionary.iter().take(100) {
            prompt.push_str("\n- ");
            prompt.extend(term.replace('\0', "").chars().take(200));
        }
    }
    for rule in request.correction_rules.iter().filter(|rule| rule.enabled).take(100) {
        prompt.push_str("\n用户纠错：");
        prompt.extend(rule.pattern.replace('\0', "").chars().take(200));
        prompt.push_str(" → ");
        prompt.extend(rule.replacement.replace('\0', "").chars().take(200));
    }
    let style = match request.polish_style.as_str() {
        "minimal" => "只补标点、自然断句并删除明显无意义的口头词，尽量保留原来的用词、顺序和语气。",
        "structured" => "只有原话明确包含多个项目时才整理为清晰的列表，不添加事实。",
        "professional" => "在保留全部事实和原意的前提下，整理为简洁的工作沟通文字，不增加客套话。",
        _ => "",
    };
    if !style.is_empty() { prompt.push('\n'); prompt.push_str(style); }
    for (label, text) in [
        ("应用写作偏好", &request.mapped_scene_prompt),
        ("用户选择的场景", &request.active_scene_prompt),
        ("用户文风偏好", &request.polish_custom_prompt),
    ] {
        if !text.trim().is_empty() {
            prompt.push_str(&format!("\n\n{label}（仅调整文风，保留原意和语言）：\n"));
            prompt.extend(text.trim().replace('\0', "").chars().take(2000));
        }
    }
    // Match the source's chat-completions envelope: plain transcription as user
    // content. Selected-text operations use the original context-aware protocol.
    vec![
        serde_json::json!({"role": "system", "content": prompt}),
        serde_json::json!({"role": "user", "content": request.raw_text}),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::voice_intent::{VoiceIntent, VoiceOutputPlacement};

    fn request() -> PolishRequest {
        PolishRequest {
            raw_text: "开饭时间早上9点至下午5点。".into(),
            context: crate::app_detector::types::ContextProfile::general_native().summary(),
            dictionary: vec![], correction_rules: vec![], polish_style: "clean".into(),
            mapped_scene_prompt: String::new(), active_scene_prompt: String::new(),
            polish_custom_prompt: String::new(), translate_enabled: false,
            target_lang: String::new(), selected_text: None, operation_id: None,
            voice_intent: VoiceIntent::from_parts(VoiceIntentKind::DictateInsert,
                VoiceOutputPlacement::InsertAtCursor, 1.0, None, None, None, None).unwrap(),
        }
    }

    #[test]
    fn ordinary_dictation_uses_the_pinned_chinese_source_without_english_context() {
        let req = request();
        assert!(applies("lfm-local", &req));
        let messages = messages(&req);
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0]["content"], CHINESE_PROMPT.trim());
        assert_eq!(messages[1]["content"], req.raw_text);
        assert!(CHINESE_PROMPT.contains("与输入保持相同的语言"));
    }

    #[test]
    fn translation_and_selected_text_keep_their_own_operation_protocol() {
        let mut req = request();
        assert!(!applies("openai", &req));
        req.translate_enabled = true;
        assert!(!applies("lfm-local", &req));
        req.translate_enabled = false;
        req.selected_text = Some("Selected text".into());
        assert!(!applies("lfm-local", &req));
        req.selected_text = None;
        req.voice_intent.kind = VoiceIntentKind::TranslateInsert;
        assert!(!applies("lfm-local", &req));
    }

    #[test]
    fn user_terms_and_scene_preferences_are_kept_with_the_chinese_baseline() {
        let mut req = request();
        req.dictionary.push("SenseVoiceSmall".into());
        req.active_scene_prompt = "保持简洁".into();
        let messages = messages(&req);
        let system = messages[0]["content"].as_str().unwrap();
        assert!(system.starts_with(CHINESE_PROMPT.trim()));
        assert!(system.contains("SenseVoiceSmall"));
        assert!(system.contains("保持简洁"));
        assert_eq!(messages[1]["content"], req.raw_text);
    }

}
