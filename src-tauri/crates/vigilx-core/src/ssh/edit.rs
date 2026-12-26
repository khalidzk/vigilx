//! 远程编辑的纯逻辑：内容指纹与冲突判定（拉取 → 编辑 → 回传前比对远端是否被改）。
use sha2::{Digest, Sha256};

/// 内容指纹（sha256 hex）；空内容也有稳定值。
pub fn content_hash(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// 回传前判定：远端当前内容与拉取时指纹不同 = 冲突（别人/别的进程改了文件）。
pub fn remote_changed(original_hash: &str, current_remote: &[u8]) -> bool {
    content_hash(current_remote) != original_hash
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_is_stable_and_sensitive_to_content() {
        assert_eq!(content_hash(b"a"), content_hash(b"a"));
        assert_ne!(content_hash(b"a"), content_hash(b"b"));
        assert_eq!(content_hash(b"").len(), 64);
    }

    #[test]
    fn conflict_detected_only_when_remote_content_changed() {
        let original = content_hash(b"line1\n");
        assert!(!remote_changed(&original, b"line1\n"));
        assert!(remote_changed(&original, b"line1\nline2\n"));
    }
}
