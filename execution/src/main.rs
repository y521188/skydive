//! One search per process. The host owns authorization, DOM observations and timeout.
#[path = "../../contracts/search.rs"]
mod contracts;
#[path = "../../orchestration/search.rs"]
mod orchestration;
use contracts::Observation;
use orchestration::Task;
use serde_json::json;
use std::io::{self, BufRead, Write};

fn main() -> io::Result<()> {
    let mut task = Task::default();
    for line in io::stdin().lock().lines() {
        let obs: Observation = serde_json::from_str(&line?)?;
        let mut reply = json!({"version":1, "task":obs.task, "target":obs.target, "step":obs.step});
        let (action, reason) = task.advance(&obs);
        reply["action"] = json!(action);
        reply["reason"] = json!(reason);
        writeln!(io::stdout(), "{reply}")?;
        if task.finished() {
            break;
        }
    }
    Ok(())
}
