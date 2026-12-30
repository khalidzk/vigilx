use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::monitor::model::ListenPort;

/// 运行时探测结果；version=None 表示未安装（协议 `runtime:<name>=-`）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub struct RuntimeInfo {
    pub name: String,
    pub version: Option<String>,
}

/// 主机事实快照；核心字段缺失 = 解析错误，可选探针缺失走 degraded（不伪造）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub struct HostFacts {
    pub os_id: String,
    pub os_version: String,
    pub os_pretty: String,
    pub kernel: String,
    pub arch: String,
    #[ts(type = "number")]
    pub uptime_seconds: u64,
    pub virt: String,
    pub cpu_model: String,
    #[ts(type = "number")]
    pub cpu_cores: u32,
    #[ts(type = "number")]
    pub mem_total_bytes: u64,
    pub mounts: Vec<String>,
    pub init: String,
    pub pkg_manager: String,
    pub runtimes: Vec<RuntimeInfo>,
    /// 监听端口与进程（协议 `ports:<port>=<process>`，与监控 §12 同形）。
    pub ports: Vec<ListenPort>,
    /// 对外 IPv4 地址（hostname -I / ip addr；无工具走 degraded=addresses）。
    pub addresses: Vec<String>,
    pub failed_units: Vec<String>,
    /// 启用的高危服务（固定风险清单，见 docs/testing.md §12.1）。
    pub risky_units: Vec<String>,
    /// None = cron 探针降级（读不到），不是 0。
    #[ts(type = "number | null")]
    pub cron_count: Option<u64>,
    pub users: Vec<String>,
    pub degraded: Vec<String>,
}
