use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ControlAction {
    Select,
    Toggle,
    Scroll,
    Navigate,
}

pub fn control_action(op: &str, args: &[String]) -> bool {
    use ControlAction::*;
    let parsed: Result<ControlAction, _> = Deserialize::deserialize(
        serde::de::value::StrDeserializer::<serde::de::value::Error>::new(op),
    );
    match (parsed, args) {
        (Ok(Select), []) => true,
        (Ok(Toggle), [v]) => matches!(v.as_str(), "on" | "off"),
        (Ok(Scroll), [v]) => matches!(v.as_str(), "up" | "down" | "left" | "right"),
        (Ok(Navigate), [v]) => matches!(v.as_str(), "PageUp" | "PageDown" | "Home" | "End"),
        _ => false,
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Frame {
    pub version: u8,
    pub task: String,
    pub target: String,
    pub step: u32,
    pub command: String,
}
