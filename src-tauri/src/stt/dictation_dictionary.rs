use crate::storage::{CorrectionRule, DictionaryEntry};
use std::collections::HashMap;

#[derive(Default)]
pub struct DictationDictionary {
    rules: Vec<(String, String)>,
    terms: HashMap<String, String>,
}

#[derive(serde::Serialize)]
pub struct ConversionCandidate {
    pub id: usize,
    segment: usize,
    #[serde(skip)]
    start: usize,
    #[serde(skip)]
    end: usize,
    spoken: String,
    written: String,
}

fn word_character(character: char) -> bool {
    character.is_ascii_alphanumeric() || character == '_'
}

impl DictationDictionary {
    pub(crate) fn with_terms<'a>(words: impl IntoIterator<Item = &'a str>) -> Self {
        let mut terms = HashMap::new();
        for word in words {
            if word.is_ascii() {
                let key = word.bytes().filter(u8::is_ascii_alphanumeric)
                    .map(|byte| char::from(byte.to_ascii_lowercase())).collect::<String>();
                if !key.is_empty() { terms.entry(key).or_insert_with(|| word.to_owned()); }
            }
        }
        Self { rules: Vec::new(), terms }
    }

    pub fn new(corrections: Vec<CorrectionRule>, entries: Vec<DictionaryEntry>) -> Self {
        let mut dictionary = Self::with_terms(entries.iter().map(|entry| entry.word.as_str()));
        let mut rules = corrections.into_iter().filter(|rule| rule.enabled)
            .map(|rule| (if rule.automatic { 2 } else { 0 }, rule.id, rule.pattern, rule.replacement))
            .chain(entries.into_iter().filter_map(|entry| {
                Some((1, entry.id, entry.pronunciation?, entry.word))
            })).filter(|(_, _, pattern, _)| !pattern.is_empty()).collect::<Vec<_>>();
        rules.sort_by_key(|(kind, id, pattern, _)| (*kind, std::cmp::Reverse(pattern.len()), *id));
        dictionary.rules = rules.into_iter().map(|(_, _, from, to)| (from, to)).collect();
        dictionary
    }

    pub fn apply(&self, text: &str) -> String {
        let mut output = String::with_capacity(text.len());
        let mut offset = 0;
        while offset < text.len() {
            let tail = &text[offset..];
            let previous = text[..offset].chars().next_back();
            let rule = self.rules.iter().find(|(from, _)| {
                let Some(input) = tail.get(..from.len()) else { return false; };
                input.eq_ignore_ascii_case(from)
                    && !(previous.is_some_and(word_character) && from.starts_with(word_character))
                    && !(from.ends_with(word_character) && tail[from.len()..].starts_with(word_character))
            });
            if let Some((from, to)) = rule {
                output.push_str(to);
                offset += from.len();
            } else if let Some(character) = tail.chars().next() {
                output.push(character);
                offset += character.len_utf8();
            }
        }
        output
    }

    pub fn candidates(&self, sections: &[String]) -> Vec<ConversionCandidate> {
        let mut candidates = Vec::new();
        for (segment, text) in sections.iter().enumerate() {
            let mut consumed = 0;
            for (start, character) in text.char_indices() {
                if start < consumed || !character.is_ascii_alphanumeric()
                    || text[..start].ends_with(word_character) { continue; }
                let mut normalized = String::new();
                let mut candidate = None;
                for (relative, character) in text[start..].char_indices().take(64) {
                    if character.is_ascii_alphanumeric() {
                        normalized.push(character.to_ascii_lowercase());
                    } else if !matches!(character, ' ' | '-' | '_') {
                        break;
                    } else {
                        continue;
                    }
                    let end = start + relative + 1;
                    if text[end..].starts_with(word_character) { continue; }
                    if let Some(written) = self.terms.get(&normalized) {
                        if written.as_str() != &text[start..end] {
                            candidate = Some(ConversionCandidate {
                                id: candidates.len(), segment, start, end,
                                spoken: text[start..end].into(), written: written.clone(),
                            });
                        }
                    }
                }
                if let Some(candidate) = candidate {
                    consumed = candidate.end;
                    candidates.push(candidate);
                    if candidates.len() == 32 { return candidates; }
                }
            }
        }
        candidates
    }
}

pub fn apply_selected(sections: &mut [String], candidates: &[ConversionCandidate], ids: &[usize]) {
    for candidate in candidates.iter().rev() {
        if ids.contains(&candidate.id) {
            sections[candidate.segment].replace_range(candidate.start..candidate.end, &candidate.written);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn corrections_precede_aliases_without_cascading_or_touching_words() {
        let dict = DictationDictionary::new(
            vec![
                CorrectionRule { id: 1, pattern: "mock".into(), replacement: "Mock".into(), enabled: true, automatic: false },
                CorrectionRule { id: 2, pattern: "atom".into(), replacement: "Atom".into(), enabled: true, automatic: false },
                CorrectionRule { id: 3, pattern: "mock".into(), replacement: "Incorrect".into(), enabled: true, automatic: true },
                CorrectionRule { id: 4, pattern: "阿托姆".into(), replacement: "Incorrect".into(), enabled: true, automatic: true },
            ],
            vec![
                DictionaryEntry { id: 1, word: "atom".into(), pronunciation: Some("阿托姆".into()) },
                DictionaryEntry { id: 2, word: "different".into(), pronunciation: Some("mock 结果".into()) },
            ],
        );
        assert_eq!(dict.apply("新mock版本 mockery mock_1 阿托姆，mock 结果"), "新Mock版本 mockery mock_1 atom，Mock 结果");
    }
}
