use std::{env, fs, path::PathBuf};

use vigilx_core::monitor::parser::parse_collect_output;

/// CI `monitor-script` job 通过 VIGILX_MONITOR_FIXTURES 指向五容器实时采集目录；
/// 本地无该变量时退回到仓库内 fixtures（tests/fixtures/monitor/*.txt）。
fn fixture_dir() -> PathBuf {
    if let Ok(dir) = env::var("VIGILX_MONITOR_FIXTURES") {
        return PathBuf::from(dir);
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/monitor")
}

fn fixture_files() -> Vec<PathBuf> {
    let mut files: Vec<PathBuf> = fs::read_dir(fixture_dir())
        .expect("fixture 目录必须存在")
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "txt"))
        .collect();
    files.sort();
    files
}

/// 通用不变量：目录里每一份采集输出（本地 fixture 或 CI 实时产物）都必须可解析且数值自洽。
#[test]
fn monitor_fixtures_parse_all_outputs() {
    let files = fixture_files();
    assert!(!files.is_empty(), "没有找到任何 fixture");

    for path in files {
        let raw = fs::read_to_string(&path).expect("fixture 必须是 UTF-8 文本");
        let outcome = parse_collect_output(&raw)
            .unwrap_or_else(|error| panic!("{} 解析失败：{error}", path.display()));
        let snapshot = outcome.snapshot;

        assert!(
            snapshot.cpu_cores > 0,
            "{}: cpu_cores 必须为正",
            path.display()
        );
        assert!(snapshot.load1 >= 0.0, "{}: load1 不得为负", path.display());
        assert!(
            snapshot.memory_used_bytes <= snapshot.memory_total_bytes,
            "{}: mem_used 不得超过 mem_total",
            path.display()
        );
        assert!(
            snapshot.memory_total_bytes > 0,
            "{}: mem_total 必须为正（0 说明 awk 溢出或 /proc 不可读）",
            path.display()
        );
        for disk in &snapshot.disks {
            assert!(
                disk.used_bytes <= disk.total_bytes,
                "{}: df {} used 不得超过 total",
                path.display(),
                disk.mount
            );
        }
        assert!(
            outcome.ignored_lines.is_empty(),
            "{}: 出现未识别行 {:?}",
            path.display(),
            outcome.ignored_lines
        );

        println!(
            "{}: cores={} load1={} disks={} ports={} degraded={:?}",
            path.display(),
            snapshot.cpu_cores,
            snapshot.load1,
            snapshot.disks.len(),
            snapshot.ports.len(),
            snapshot.degraded
        );
    }
}

/// 降级语义：缺工具时脚本只输出核心字段 + `degraded=<probe>`，parser 不得伪造可选数据。
/// 固定读仓库内 fixture，不依赖 CI 的实时采集目录（实时 busybox 镜像可能有 cpuinfo）。
#[test]
fn monitor_fixtures_busybox_probe_degradation_is_faithful() {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/monitor/busybox.txt");
    let raw = fs::read_to_string(&path).expect("仓库内 busybox fixture 必须存在且可读");
    let outcome = parse_collect_output(&raw).expect("降级输出必须可解析");
    let snapshot = outcome.snapshot;

    assert_eq!(snapshot.cpu_model, "unknown", "缺 cpu_model 时应为 unknown");
    assert!(snapshot.boot_epoch_seconds.is_none(), "缺 boot 时不得伪造");
    assert!(
        snapshot.disks.is_empty()
            && snapshot.interfaces.is_empty()
            && snapshot.ports.is_empty()
            && snapshot.failed_services.is_empty()
            && snapshot.process_top.is_empty(),
        "降级项不得被伪造为空数组之外的数据"
    );
    assert_eq!(
        snapshot.degraded,
        vec!["disks", "network", "ports", "processes", "services"],
        "降级项应与脚本上报一致（parser 排序去重后）"
    );
    assert!(outcome.ignored_lines.is_empty(), "降级输出中不应有未识别行");
}
