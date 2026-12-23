use std::collections::VecDeque;

use crate::error::VigilxError;

/// 默认容量：1 秒刷新 × 10 分钟（product-plan §监控：本地保留 7 天由存储层负责，内存只保热数据）。
pub const DEFAULT_CAPACITY: usize = 600;

/// 固定容量环形缓冲；满了丢弃最旧样本，读端永远看到最新窗口。
#[derive(Debug)]
pub struct RingBuffer<T> {
    items: VecDeque<T>,
    capacity: usize,
}

impl<T> RingBuffer<T> {
    pub fn new(capacity: usize) -> Result<Self, VigilxError> {
        if capacity == 0 {
            return Err(VigilxError::Config("环形缓冲容量必须大于 0".to_string()));
        }
        Ok(Self {
            items: VecDeque::with_capacity(capacity),
            capacity,
        })
    }

    pub fn push(&mut self, value: T) {
        if self.items.len() == self.capacity {
            self.items.pop_front();
        }
        self.items.push_back(value);
    }

    pub fn latest(&self) -> Option<&T> {
        self.items.back()
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    pub fn iter(&self) -> impl Iterator<Item = &T> {
        self.items.iter()
    }
}

#[cfg(test)]
mod tests {
    use super::{RingBuffer, DEFAULT_CAPACITY};
    use crate::error::VigilxError;

    #[test]
    fn zero_capacity_is_a_config_error() {
        assert!(matches!(
            RingBuffer::<u32>::new(0),
            Err(VigilxError::Config(_))
        ));
    }

    #[test]
    fn push_beyond_capacity_drops_oldest_sample() {
        let mut buffer = RingBuffer::new(3).expect("容量合法");
        for value in [1, 2, 3, 4] {
            buffer.push(value);
        }
        let collected: Vec<_> = buffer.iter().copied().collect();
        assert_eq!(collected, vec![2, 3, 4]);
        assert_eq!(buffer.len(), 3);
        assert_eq!(buffer.latest(), Some(&4));
    }

    #[test]
    fn iter_walks_oldest_to_newest() {
        let mut buffer = RingBuffer::new(4).expect("容量合法");
        buffer.push("a");
        buffer.push("b");
        buffer.push("c");
        let collected: Vec<_> = buffer.iter().copied().collect();
        assert_eq!(collected, vec!["a", "b", "c"]);
    }

    #[test]
    fn latest_on_empty_buffer_is_none() {
        let buffer: RingBuffer<u32> = RingBuffer::new(DEFAULT_CAPACITY).expect("容量合法");
        assert!(buffer.is_empty());
        assert_eq!(buffer.latest(), None);
    }
}
