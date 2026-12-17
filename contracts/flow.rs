use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Frame {
    pub version: u8,
    pub task: String,
    pub target: String,
    pub step: u32,
    pub command: String,
}
