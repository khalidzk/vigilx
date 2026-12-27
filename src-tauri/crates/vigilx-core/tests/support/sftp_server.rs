//! 进程内 SFTP 服务端（russh-sftp server）：chroot 到临时目录，真实磁盘读写。
//! 供 ssh_it 集成测试使用（红线：不连真实主机）；PR-B 传输测试复用同一实现。
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::atomic::{AtomicU32, Ordering},
    time::UNIX_EPOCH,
};

use russh_sftp::protocol::{
    Attrs, Data, File, FileAttributes, Handle, Name, OpenFlags, SftpHandle, SftpString, Status,
    StatusCode, Version,
};
use tokio::sync::Mutex;

pub struct SftpServer {
    root: PathBuf,
    next_id: AtomicU32,
    handles: Mutex<HashMap<String, OpenEntry>>,
    reject_setstat: bool,
}

enum OpenEntry {
    Dir {
        path: PathBuf,
        exhausted: bool,
    },
    File {
        path: PathBuf,
        buffer: Vec<u8>,
        writable: bool,
        dirty: bool,
    },
}

impl SftpServer {
    pub fn new(root: impl Into<PathBuf>, reject_setstat: bool) -> Self {
        Self {
            root: root.into(),
            next_id: AtomicU32::new(1),
            handles: Mutex::new(HashMap::new()),
            reject_setstat,
        }
    }

    /// 虚拟路径（`/` 开头）映射到 chroot 内的磁盘路径；拒绝越出根目录。
    fn resolve(&self, path: &SftpString) -> Result<PathBuf, StatusCode> {
        let virtual_path = String::from_utf8_lossy(path.as_ref()).to_string();
        let trimmed = virtual_path.trim_start_matches('/');
        if trimmed.split('/').any(|part| part == "..") {
            return Err(StatusCode::PermissionDenied);
        }
        let resolved = if trimmed.is_empty() {
            self.root.clone()
        } else {
            self.root.join(trimmed)
        };
        if !resolved.starts_with(&self.root) {
            return Err(StatusCode::PermissionDenied);
        }
        Ok(resolved)
    }

    fn allocate_handle(&self) -> SftpHandle {
        SftpHandle::from(format!(
            "h-{}",
            self.next_id.fetch_add(1, Ordering::Relaxed)
        ))
    }

    fn ok(id: u32) -> Status {
        Status {
            id,
            status_code: StatusCode::Ok,
            error_message: "sftp test server".to_string(),
            language_tag: "en-US".to_string(),
        }
    }

    fn io_code(error: &std::io::Error) -> StatusCode {
        match error.kind() {
            std::io::ErrorKind::NotFound => StatusCode::NoSuchFile,
            std::io::ErrorKind::AlreadyExists => StatusCode::Failure,
            std::io::ErrorKind::PermissionDenied => StatusCode::PermissionDenied,
            _ => StatusCode::Failure,
        }
    }

    fn attrs(metadata: &std::fs::Metadata) -> FileAttributes {
        let mtime = metadata
            .modified()
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .map(|duration| duration.as_secs() as u32);
        FileAttributes {
            size: Some(metadata.len()),
            #[cfg(unix)]
            permissions: {
                use std::os::unix::fs::PermissionsExt;
                Some(metadata.permissions().mode())
            },
            #[cfg(windows)]
            permissions: Some(if metadata.is_dir() {
                0o040755
            } else if metadata.permissions().readonly() {
                0o100444
            } else {
                0o100644
            }),
            mtime,
            ..Default::default()
        }
    }

    fn apply_permissions(path: &std::path::Path, attrs: &FileAttributes) {
        let Some(mode) = attrs.permissions else {
            return;
        };
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let permissions = std::fs::Permissions::from_mode(mode & 0o777);
            if let Err(error) = std::fs::set_permissions(path, permissions) {
                eprintln!("test sftp set permissions: {error}");
            }
        }
        #[cfg(windows)]
        {
            let mut permissions = match std::fs::metadata(path) {
                Ok(metadata) => metadata.permissions(),
                Err(_) => return,
            };
            permissions.set_readonly(mode & 0o200 == 0);
            if let Err(error) = std::fs::set_permissions(path, permissions) {
                eprintln!("test sftp set permissions: {error}");
            }
        }
    }
}

impl russh_sftp::server::Handler for SftpServer {
    type Error = StatusCode;

    fn unimplemented(&self) -> Self::Error {
        StatusCode::OpUnsupported
    }

    async fn init(
        &mut self,
        _version: u32,
        _extensions: HashMap<String, String>,
    ) -> Result<Version, Self::Error> {
        Ok(Version::new())
    }

    async fn realpath(&mut self, id: u32, _path: SftpString) -> Result<Name, Self::Error> {
        // 单根文件系统：任何路径都规范到 "/"（客户端随后用绝对路径操作）。
        Ok(Name {
            id,
            files: vec![File::dummy("/")],
        })
    }

    async fn opendir(&mut self, id: u32, path: SftpString) -> Result<Handle, Self::Error> {
        let resolved = self.resolve(&path)?;
        let metadata = std::fs::metadata(&resolved).map_err(|error| Self::io_code(&error))?;
        if !metadata.is_dir() {
            return Err(StatusCode::NoSuchFile);
        }
        let handle = self.allocate_handle();
        self.handles.lock().await.insert(
            String::from_utf8_lossy(handle.as_ref()).to_string(),
            OpenEntry::Dir {
                path: resolved,
                exhausted: false,
            },
        );
        Ok(Handle { id, handle })
    }

    async fn readdir(&mut self, id: u32, handle: SftpHandle) -> Result<Name, Self::Error> {
        let key = String::from_utf8_lossy(handle.as_ref()).to_string();
        let mut handles = self.handles.lock().await;
        let Some(OpenEntry::Dir { path, exhausted }) = handles.get_mut(&key) else {
            return Err(StatusCode::Failure);
        };
        if *exhausted {
            return Err(StatusCode::Eof);
        }
        *exhausted = true;
        let mut files = Vec::new();
        let entries = match std::fs::read_dir(path) {
            Ok(entries) => entries,
            Err(error) => return Err(Self::io_code(&error)),
        };
        for entry in entries {
            let Ok(entry) = entry else { continue };
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            files.push(File::new(
                entry.file_name().to_string_lossy().to_string(),
                Self::attrs(&metadata),
            ));
        }
        Ok(Name { id, files })
    }

    async fn stat(&mut self, id: u32, path: SftpString) -> Result<Attrs, Self::Error> {
        let resolved = self.resolve(&path)?;
        let metadata = std::fs::metadata(&resolved).map_err(|error| Self::io_code(&error))?;
        Ok(Attrs {
            id,
            attrs: Self::attrs(&metadata),
        })
    }

    async fn mkdir(
        &mut self,
        id: u32,
        path: SftpString,
        _attrs: FileAttributes,
    ) -> Result<Status, Self::Error> {
        let resolved = self.resolve(&path)?;
        std::fs::create_dir(&resolved).map_err(|error| Self::io_code(&error))?;
        Ok(Self::ok(id))
    }

    async fn rmdir(&mut self, id: u32, path: SftpString) -> Result<Status, Self::Error> {
        let resolved = self.resolve(&path)?;
        std::fs::remove_dir(&resolved).map_err(|error| Self::io_code(&error))?;
        Ok(Self::ok(id))
    }

    async fn remove(&mut self, id: u32, filename: SftpString) -> Result<Status, Self::Error> {
        let resolved = self.resolve(&filename)?;
        std::fs::remove_file(&resolved).map_err(|error| Self::io_code(&error))?;
        Ok(Self::ok(id))
    }

    async fn rename(
        &mut self,
        id: u32,
        oldpath: SftpString,
        newpath: SftpString,
    ) -> Result<Status, Self::Error> {
        let from = self.resolve(&oldpath)?;
        let to = self.resolve(&newpath)?;
        std::fs::rename(&from, &to).map_err(|error| Self::io_code(&error))?;
        Ok(Self::ok(id))
    }

    async fn setstat(
        &mut self,
        id: u32,
        path: SftpString,
        attrs: FileAttributes,
    ) -> Result<Status, Self::Error> {
        if self.reject_setstat {
            return Err(StatusCode::OpUnsupported);
        }
        let resolved = self.resolve(&path)?;
        std::fs::metadata(&resolved).map_err(|error| Self::io_code(&error))?;
        Self::apply_permissions(&resolved, &attrs);
        Ok(Self::ok(id))
    }

    async fn open(
        &mut self,
        id: u32,
        filename: SftpString,
        flags: OpenFlags,
        attrs: FileAttributes,
    ) -> Result<Handle, Self::Error> {
        let resolved = self.resolve(&filename)?;
        let existed = resolved.exists();
        let writable = flags.contains(OpenFlags::WRITE) || flags.contains(OpenFlags::CREATE);
        if writable && existed && !flags.contains(OpenFlags::TRUNCATE) {
            let metadata = std::fs::metadata(&resolved).map_err(|error| Self::io_code(&error))?;
            if metadata.permissions().readonly() {
                return Err(StatusCode::PermissionDenied);
            }
        }
        let buffer = if flags.contains(OpenFlags::CREATE) && !existed {
            std::fs::write(&resolved, b"").map_err(|error| Self::io_code(&error))?;
            Self::apply_permissions(&resolved, &attrs);
            Vec::new()
        } else if flags.contains(OpenFlags::TRUNCATE) {
            std::fs::write(&resolved, b"").map_err(|error| Self::io_code(&error))?;
            Self::apply_permissions(&resolved, &attrs);
            Vec::new()
        } else {
            std::fs::read(&resolved).map_err(|error| Self::io_code(&error))?
        };
        let handle = self.allocate_handle();
        self.handles.lock().await.insert(
            String::from_utf8_lossy(handle.as_ref()).to_string(),
            OpenEntry::File {
                path: resolved,
                buffer,
                writable,
                dirty: false,
            },
        );
        Ok(Handle { id, handle })
    }

    async fn read(
        &mut self,
        id: u32,
        handle: SftpHandle,
        offset: u64,
        len: u32,
    ) -> Result<Data, Self::Error> {
        let key = String::from_utf8_lossy(handle.as_ref()).to_string();
        let handles = self.handles.lock().await;
        let Some(OpenEntry::File { buffer, .. }) = handles.get(&key) else {
            return Err(StatusCode::Failure);
        };
        let start = offset.min(buffer.len() as u64) as usize;
        let end = (start + len as usize).min(buffer.len());
        Ok(Data {
            id,
            data: buffer[start..end].to_vec(),
        })
    }

    async fn write(
        &mut self,
        id: u32,
        handle: SftpHandle,
        offset: u64,
        data: Vec<u8>,
    ) -> Result<Status, Self::Error> {
        let key = String::from_utf8_lossy(handle.as_ref()).to_string();
        let mut handles = self.handles.lock().await;
        let Some(OpenEntry::File {
            buffer,
            writable,
            dirty,
            ..
        }) = handles.get_mut(&key)
        else {
            return Err(StatusCode::Failure);
        };
        if !*writable {
            return Err(StatusCode::PermissionDenied);
        }
        let end = offset as usize + data.len();
        if buffer.len() < end {
            buffer.resize(end, 0);
        }
        buffer[offset as usize..end].copy_from_slice(&data);
        *dirty = true;
        Ok(Self::ok(id))
    }

    async fn close(&mut self, id: u32, handle: SftpHandle) -> Result<Status, Self::Error> {
        let key = String::from_utf8_lossy(handle.as_ref()).to_string();
        let entry = self.handles.lock().await.remove(&key);
        if let Some(OpenEntry::File {
            path,
            buffer,
            dirty,
            ..
        }) = entry
        {
            if dirty {
                std::fs::write(&path, &buffer).map_err(|error| Self::io_code(&error))?;
            }
        }
        Ok(Self::ok(id))
    }
}
