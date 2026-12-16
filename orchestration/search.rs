use crate::contracts::{Action, Observation, Reason, State, VERSION};

#[derive(Default)]
pub struct Task {
    binding: Option<(String, String)>,
    previous: Option<Action>,
    step: u32,
}

impl Task {
    pub fn finished(&self) -> bool {
        matches!(self.previous, Some(Action::Done | Action::Stop))
    }

    pub fn advance(&mut self, obs: &Observation) -> (Action, Reason) {
        let (action, reason) = self.decide(obs);
        self.previous = Some(action);
        self.step += 1;
        (action, reason)
    }

    fn decide(&mut self, obs: &Observation) -> (Action, Reason) {
        use Action::*;
        use State::*;
        if self.finished() || obs.state == Cancel {
            return (Stop, Reason::CancelledOrFinished);
        }
        if obs.version != VERSION
            || obs.step != self.step
            || obs.task.is_empty()
            || obs.target.is_empty()
        {
            return (Stop, Reason::InvalidObservation);
        }
        let current = (obs.task.clone(), obs.target.clone());
        if self.binding.get_or_insert_with(|| current.clone()) != &current {
            return (Stop, Reason::BindingChanged);
        }
        let action = match (self.previous, obs.state) {
            (None, Closed) => Expand,
            (None | Some(Expand), Ready) => Fill,
            (Some(Fill), Filled) => Submit,
            (Some(Submit), Results) => Done,
            _ => return (Stop, Reason::UnexpectedState),
        };
        (action, Reason::Ok)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Action::*;
    use State::*;

    fn sample(step: u32, state: State) -> Observation {
        Observation {
            version: VERSION,
            task: "a".into(),
            target: "b".into(),
            step,
            state,
        }
    }

    #[test]
    fn both_routes_complete_only_after_readback() {
        for delayed in [false, true] {
            let mut task = Task::default();
            let mut events = vec![(Ready, Fill), (Filled, Submit), (Results, Done)];
            if delayed {
                events.insert(0, (Closed, Expand));
            }
            for (i, (state, action)) in events.into_iter().enumerate() {
                assert_eq!(task.advance(&sample(i as u32, state)).0, action);
            }
            assert!(task.finished());
        }
    }

    #[test]
    fn stale_cancelled_or_rebound_observations_are_terminal() {
        for bad in [
            sample(0, Filled),
            sample(1, Cancel),
            sample(1, Results),
            Observation {
                task: "old".into(),
                ..sample(1, Filled)
            },
            Observation {
                target: "other".into(),
                ..sample(1, Filled)
            },
            Observation {
                version: 2,
                ..sample(1, Filled)
            },
        ] {
            let mut task = Task::default();
            assert_eq!(task.advance(&sample(0, Ready)).0, Fill);
            assert_eq!(task.advance(&bad).0, Stop);
            assert_eq!(task.advance(&sample(2, Filled)).0, Stop);
        }
    }

    #[test]
    fn never_repeat_submit() {
        let mut task = Task::default();
        task.advance(&sample(0, Ready));
        assert_eq!(task.advance(&sample(1, Filled)).0, Submit);
        assert_eq!(task.advance(&sample(2, Filled)).0, Stop);
    }
}
