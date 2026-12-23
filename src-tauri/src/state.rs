use std::sync::Mutex;

use crate::error::VigilxError;
use crate::monitor::model::MonitorSnapshot;
use crate::monitor::parser::parse_collect_output;
use crate::monitor::ring_buffer::RingBuffer;

/// 一台主机的监控样本历史。
#[derive(Debug)]
pub struct MonitorHistory {
    samples: RingBuffer<MonitorSnapshot>,
}

impl MonitorHistory {
    fn ingest(&mut self, raw: &str) -> Result<MonitorSnapshot, VigilxError> {
        let outcome = parse_collect_output(raw)?;
        self.samples.push(outcome.snapshot.clone());
        Ok(outcome.snapshot)
    }
}

/// 全局应用状态；M0 只挂监控历史，SSH 会话管理在 §4 加入。
#[derive(Debug)]
pub struct AppState {
    monitor: Mutex<MonitorHistory>,
}

impl AppState {
    pub fn new(monitor_capacity: usize) -> Result<Self, VigilxError> {
        Ok(Self {
            monitor: Mutex::new(MonitorHistory {
                samples: RingBuffer::new(monitor_capacity)?,
            }),
        })
    }

    pub fn ingest_monitor_sample(&self, raw: &str) -> Result<MonitorSnapshot, VigilxError> {
        let mut history = self.lock_monitor();
        history.ingest(raw)
    }

    pub fn latest_monitor_snapshot(&self) -> Option<MonitorSnapshot> {
        self.lock_monitor().samples.latest().cloned()
    }

    fn lock_monitor(&self) -> std::sync::MutexGuard<'_, MonitorHistory> {
        self.monitor
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

#[cfg(test)]
mod tests {
    use super::AppState;
    use crate::error::VigilxError;

    const SAMPLE: &str = "uptime=1\ncpu_cores=1\nmem_total=10\nmem_used=5\nload1=0\n";

    #[test]
    fn ingest_returns_snapshot_and_keeps_latest_queryable() {
        let state = AppState::new(2).expect("容量合法");
        let snapshot = state.ingest_monitor_sample(SAMPLE).expect("样本合法");
        assert_eq!(state.latest_monitor_snapshot(), Some(snapshot));
    }

    #[test]
    fn invalid_sample_is_rejected_and_does_not_poison_state() {
        let state = AppState::new(2).expect("容量合法");
        let error = state
            .ingest_monitor_sample("uptime=1")
            .expect_err("缺核心字段必须报错");
        assert!(matches!(error, VigilxError::Parse(_)));
        assert_eq!(state.latest_monitor_snapshot(), None);
        state
            .ingest_monitor_sample(SAMPLE)
            .expect("报错之后状态仍可用");
    }
}
