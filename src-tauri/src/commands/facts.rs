//! 主机事实命令（SPEC-0006 §3.2）：一次 exec 采集 + 会话级缓存。
use std::collections::HashMap;

use tauri::State;
use tokio::sync::Mutex;
use vigilx_core::error::VigilxError;
use vigilx_core::facts::model::HostFacts;

use crate::ssh_sessions::SshSessions;

const FACTS_SCRIPT: &str = include_str!("../../resources/facts/collect.sh");

/// 会话级事实缓存：连接后采集一次；会话关闭时清除。
#[derive(Default)]
pub struct FactsCache {
    entries: Mutex<HashMap<String, HostFacts>>,
}

impl FactsCache {
    pub async fn insert(&self, session_id: String, facts: HostFacts) {
        self.entries.lock().await.insert(session_id, facts);
    }

    pub async fn get(&self, session_id: &str) -> Option<HostFacts> {
        self.entries.lock().await.get(session_id).cloned()
    }

    pub async fn remove(&self, session_id: &str) {
        self.entries.lock().await.remove(session_id);
    }
}

/// 一次 exec 采集主机事实并缓存（重复调用覆盖为最新）。
#[tauri::command]
pub async fn collect_host_facts(
    sessions: State<'_, SshSessions>,
    cache: State<'_, FactsCache>,
    session_id: String,
) -> Result<HostFacts, VigilxError> {
    collect_facts(&sessions.registry, &cache, &session_id).await
}

/// 采集 + 缓存的内部实现；AI 工具执行器（commands::ai）复用同一路径。
pub async fn collect_facts(
    registry: &crate::sessions::SessionRegistry,
    cache: &FactsCache,
    session_id: &str,
) -> Result<HostFacts, VigilxError> {
    let session = registry.session(session_id).await?;
    let output = session.lock().await.exec(FACTS_SCRIPT).await?;
    let raw = String::from_utf8_lossy(&output.stdout);
    let facts = vigilx_core::facts::parser::parse_facts_output(&raw)?;
    // exec 最长 30s：期间会话可能已被 close_session 清除；insert 前复检存活，
    // 避免迟到结果留下已关闭会话的孤儿缓存（close 时 remove 已先执行）。
    registry.session(session_id).await?;
    cache.insert(session_id.to_string(), facts.clone()).await;
    Ok(facts)
}

/// 读取缓存的事实；未采集返回 None（前端按需触发采集）。
#[tauri::command]
pub async fn get_host_facts(
    cache: State<'_, FactsCache>,
    session_id: String,
) -> Result<Option<HostFacts>, VigilxError> {
    Ok(cache.get(&session_id).await)
}

#[cfg(test)]
mod tests {
    use super::FactsCache;
    use vigilx_core::facts::parser::parse_facts_output;

    #[tokio::test]
    async fn cache_insert_get_remove_round_trip() {
        let cache = FactsCache::default();
        let facts =
            parse_facts_output("kernel=k\narch=x86_64\nuptime=1\ncpu_cores=2\nmem_total=1024\n")
                .unwrap();
        assert!(cache.get("s1").await.is_none());
        cache.insert("s1".into(), facts.clone()).await;
        assert_eq!(cache.get("s1").await, Some(facts));
        cache.remove("s1").await;
        assert!(cache.get("s1").await.is_none());
    }
}
