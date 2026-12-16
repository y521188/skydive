use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Observation {
    pub version: u8,
    pub task: String,
    pub target: String,
    pub step: u32,
    pub state: State,
}

#[derive(Debug, Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Closed,
    Ready,
    Filled,
    Results,
    Cancel,
}

#[derive(Debug, PartialEq, Serialize, Copy, Clone)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Expand,
    Fill,
    Submit,
    Done,
    Stop,
}

pub const VERSION: u8 = 1;

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Reason {
    Ok,
    CancelledOrFinished,
    InvalidObservation,
    BindingChanged,
    UnexpectedState,
}

#[derive(Serialize)]
pub struct Reply {
    pub version: u8,
    pub task: String,
    pub target: String,
    pub step: u32,
    pub action: Action,
    pub reason: Reason,
}
