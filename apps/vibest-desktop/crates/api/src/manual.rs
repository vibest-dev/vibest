//! Types for schemas typify cannot generate (build.rs HAND_WRITTEN), each with a test decoding a recorded sample.

use serde::{Deserialize, Serialize};

/// `Form.When`: show a form field only when another field's value is (or is not) `value`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FormWhen {
    pub key: String,
    pub op: FormWhenOp,
    pub value: FormWhenValue,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FormWhenOp {
    Eq,
    Neq,
}

/// A string, a boolean or a number; Effect encodes a non-finite number as the string "Infinity", "-Infinity" or "NaN".
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum FormWhenValue {
    Bool(bool),
    Number(f64),
    String(String),
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_form_when_samples() {
        let when: Vec<FormWhen> = serde_json::from_str(
            r#"[{"key":"kind","op":"eq","value":"cron"},{"key":"enabled","op":"neq","value":false},{"key":"n","op":"eq","value":3}]"#,
        )
        .unwrap();
        assert_eq!(when[0].value, FormWhenValue::String("cron".into()));
        assert_eq!(when[1].op, FormWhenOp::Neq);
        assert_eq!(when[1].value, FormWhenValue::Bool(false));
        assert_eq!(when[2].value, FormWhenValue::Number(3.0));
    }
}
