use crate::flow_contract::{control_action, Frame};
use std::collections::HashSet;

#[derive(Default)]
pub struct Flow {
    binding: Option<(String, String)>,
    next: u32,
    writes: HashSet<String>,
}

impl Flow {
    // A rejection terminates the pipe. The host waits for readback before sending another frame.
    pub fn accept(&mut self, frame: &Frame) -> bool {
        if frame.version != 1
            || frame.task.is_empty()
            || frame.target.is_empty()
            || frame.step != self.next
            || self.next >= 32
            || frame.command.len() > 4096
        {
            return false;
        }
        let binding = (frame.task.clone(), frame.target.clone());
        if self.binding.get_or_insert_with(|| binding.clone()) != &binding {
            return false;
        }
        let Ok(parts) = serde_json::from_str::<Vec<String>>(&frame.command) else {
            return false;
        };
        let [op, key, rest @ ..] = parts.as_slice() else {
            return false;
        };
        if key.is_empty()
            || key.len() > 48
            || !key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
        {
            return false;
        }
        match (op.as_str(), rest) {
            ("read" | "click", []) => {}
            ("watch", [v]) if v.len() <= 2048 => {}
            ("set" | "wait", [v])
                if !v.is_empty() && v.len() <= 2048 && !v.contains(char::is_control) => {}
            _ if control_action(op, rest) => {}
            _ => return false,
        }
        if !matches!(op.as_str(), "read" | "watch" | "wait") && !self.writes.insert(key.clone()) {
            return false;
        }
        self.next += 1;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn frame(step: u32, command: &str) -> Frame {
        Frame {
            version: 1,
            task: "t".into(),
            target: "a".into(),
            step,
            command: command.into(),
        }
    }

    #[test]
    fn reject_replay_and_rebinding() {
        let cmd = r#"["click","save"]"#;
        for field in ["task", "target", "step", "duplicate", "version"] {
            let mut flow = Flow::default();
            assert!(flow.accept(&frame(0, cmd)));
            let mut next = frame(1, r#"["read","result"]"#);
            match field {
                "task" => next.task.push('x'),
                "target" => next.target.push('x'),
                "step" => next.step = 0,
                "duplicate" => next.command = cmd.into(),
                _ => next.version = 2,
            }
            assert!(!flow.accept(&next));
        }
    }

    #[test]
    fn bounded_control_actions_are_writes() {
        for cmd in [
            r#"["select","item"]"#,
            r#"["toggle","item","off"]"#,
            r#"["scroll","item","left"]"#,
            r#"["navigate","item","End"]"#,
        ] {
            let mut flow = Flow::default();
            assert!(flow.accept(&frame(0, cmd)));
            assert!(!flow.accept(&frame(1, r#"["click","item"]"#)));
        }
        for cmd in [
            r#"["select","item","other"]"#,
            r#"["toggle","item","true"]"#,
            r#"["scroll","item","End"]"#,
            r#"["navigate","item","Alt+F4"]"#,
        ] {
            assert!(!Flow::default().accept(&frame(0, cmd)));
        }
    }

    #[test]
    fn limit_and_shape() {
        let mut flow = Flow::default();
        for i in 0..33 {
            assert_eq!(flow.accept(&frame(i, r#"["read","x"]"#)), i < 32);
        }
        for bad in [
            "",
            "{}",
            r#"["click","x","y"]"#,
            r#"["set","x"]"#,
            r#"["wait","x",""]"#,
            r#"["read","#,
            r#"["exec","x"]"#,
        ] {
            assert!(!Flow::default().accept(&frame(0, bad)));
        }
    }
}
