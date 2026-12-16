//! One search per process. The host owns authorization, DOM observations and timeout.
#[path = "../../contracts/search.rs"]
mod contracts;
#[path = "../../orchestration/search.rs"]
mod orchestration;
use contracts::{Observation, Reply, VERSION};
use orchestration::Task;

use std::io::{self, BufRead, Write};

fn main() -> io::Result<()> {
    let mut task = Task::default();
    for line in io::stdin().lock().lines() {
        let obs: Observation = serde_json::from_str(&line?)?;
        let (action, reason) = task.advance(&obs);
        let reply = Reply {
            version: VERSION,
            task: obs.task,
            target: obs.target,
            step: obs.step,
            action,
            reason,
        };
        let mut output = io::stdout().lock();
        serde_json::to_writer(&mut output, &reply)?;
        writeln!(output)?;
        output.flush()?;
        if task.finished() {
            break;
        }
    }
    Ok(())
}
