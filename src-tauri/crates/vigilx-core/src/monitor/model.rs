use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// 单块磁盘用量；协议 `df:<mount>=total,used`，单位字节。
///
/// `u64` 字段在 TS 侧声明为 `number`：字节数远小于 2^53，JSON 原生 number 即可，不用 bigint。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub struct DiskUsage {
    pub mount: String,
    #[ts(type = "number")]
    pub total_bytes: u64,
    #[ts(type = "number")]
    pub used_bytes: u64,
}

/// 网卡累计流量；协议 `net:<iface>=rx,tx`，单位字节。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub struct NetInterface {
    pub name: String,
    #[ts(type = "number")]
    pub rx_bytes: u64,
    #[ts(type = "number")]
    pub tx_bytes: u64,
}

/// 监听端口；协议 `ports:<port>=<process>`。
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub struct ListenPort {
    pub port: u16,
    pub process: String,
}

/// 高占用进程；协议 `proc_top:<pid>=<cpu>,<mem>,<command>`。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub struct ProcessUsage {
    pub pid: u32,
    pub cpu_percent: f64,
    pub mem_percent: f64,
    pub command: String,
}

/// 一次采集的完整快照；字段与 docs/testing.md §12 协议一一对应。
/// `degraded` 是采集脚本显式上报的降级项（`degraded=<probe>`），不是 parser 猜测。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../../../src/lib/ipc/bindings/")]
pub struct MonitorSnapshot {
    #[ts(type = "number")]
    pub uptime_seconds: u64,
    #[ts(type = "number | null")]
    pub boot_epoch_seconds: Option<u64>,
    pub cpu_model: String,
    pub cpu_cores: u32,
    #[ts(type = "number")]
    pub memory_total_bytes: u64,
    #[ts(type = "number")]
    pub memory_used_bytes: u64,
    pub load1: f64,
    pub disks: Vec<DiskUsage>,
    pub interfaces: Vec<NetInterface>,
    pub ports: Vec<ListenPort>,
    pub failed_services: Vec<String>,
    pub process_top: Vec<ProcessUsage>,
    pub degraded: Vec<String>,
}
