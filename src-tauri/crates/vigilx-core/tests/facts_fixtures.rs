use std::{env, fs, path::PathBuf};

use vigilx_core::facts::parser::parse_facts_output;

fn fixture_dir() -> PathBuf {
    if let Ok(dir) = env::var("VIGILX_FACTS_FIXTURES") {
        return PathBuf::from(dir);
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/facts")
}

#[test]
fn facts_fixtures_parse_all_outputs() {
    let mut files: Vec<PathBuf> = fs::read_dir(fixture_dir())
        .expect("fixture 目录必须存在")
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "txt"))
        .collect();
    files.sort();
    assert!(!files.is_empty(), "没有找到任何 facts fixture");
    for path in files {
        let raw = fs::read_to_string(&path).expect("fixture 必须是 UTF-8");
        let facts = parse_facts_output(&raw)
            .unwrap_or_else(|error| panic!("{} 解析失败：{error}", path.display()));
        assert!(
            facts.cpu_cores > 0,
            "{}: cpu_cores 必须为正",
            path.display()
        );
        assert!(
            facts.mem_total_bytes > 0,
            "{}: mem_total 必须为正",
            path.display()
        );
        assert!(!facts.kernel.is_empty());
        assert!(!facts.arch.is_empty());
    }
}

#[test]
fn facts_degradation_is_faithful_to_script_markers() {
    let dir = fixture_dir();
    // 兼容仓库 fixture（alpine320.txt）与 CI 实时录制（alpine--3.20.txt）：按发行版前缀找文件。
    let find = |prefix: &str| -> PathBuf {
        let mut matches: Vec<PathBuf> = fs::read_dir(&dir)
            .expect("fixture 目录必须存在")
            .filter_map(Result::ok)
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with(prefix) && name.ends_with(".txt"))
            })
            .collect();
        matches.sort();
        matches
            .into_iter()
            .next()
            .unwrap_or_else(|| panic!("缺少 {prefix} fixture"))
    };
    // 真实容器录制（2026-12-29）：容器 PID1 非 systemd/openrc，init=unknown 属如实结果。
    let alpine = parse_facts_output(&fs::read_to_string(find("alpine")).unwrap()).unwrap();
    assert_eq!(alpine.os_id, "alpine");
    assert_eq!(alpine.pkg_manager, "apk");
    assert_eq!(alpine.cron_count, None, "cron 降级必须是 None 而不是 0");
    assert!(alpine.degraded.contains(&"cron".to_string()));
    assert!(alpine.degraded.contains(&"services".to_string()));
    assert!(alpine.degraded.contains(&"risky".to_string()));
    assert!(alpine
        .runtimes
        .iter()
        .all(|runtime| runtime.version.is_none()));

    let busybox = parse_facts_output(&fs::read_to_string(find("busybox")).unwrap()).unwrap();
    assert_eq!(busybox.os_id, "unknown");
    assert!(busybox.degraded.contains(&"os_release".to_string()));
    assert!(busybox.degraded.contains(&"cron".to_string()));
    assert_eq!(busybox.pkg_manager, "unknown");

    let debian = parse_facts_output(&fs::read_to_string(find("debian")).unwrap()).unwrap();
    assert_eq!(debian.os_id, "debian");
    assert_eq!(debian.pkg_manager, "apt");
    assert!(
        debian.cron_count.is_some(),
        "debian 容器 /etc/crontab 可读，cron 计数必须是真实数字"
    );
    assert!(
        debian.degraded.contains(&"services".to_string()),
        "容器无 systemd，服务探针如实降级"
    );
    assert!(!debian.users.is_empty());
}
