# 独立评审记录 · <功能名>

> 评审者：<独立上下文的代理 / 人> · 日期：<YYYY-MM-DD> · 对象：PR #<n> / commit <sha>  
> 输入：spec / plan / diff / 测试报告。不信任实现者自述，只看 diff 与规格。

## 1. 规格符合度

| PRD / NFR ID | 要求 | diff 证据（file:line） | 结论（通过 / 偏差 / 缺失） |
|---|---|---|---|

## 2. 编码标准（逐条）

- [ ] Rust：无 `unwrap/expect` 于核心路径；错误为 `VigilxError`（含稳定 code）；clippy -D warnings
- [ ] TS：Solid 2 写法（solidjs-v2 skill + vigilx-solid2）；文案走 `t()`；颜色只用 semantic token
- [ ] 测试：新行为有测试；无 skip；断言未被改弱；fixtures 与协议一致
- [ ] 反假绿：回退修复 → 新测试必须红（记录失败的测试名与输出）→ 恢复后变绿
- [ ] 安全：敏感模块改动已跑扫描；无密钥 / 真实主机交互

## 3. 阻塞项

<!-- 每条：严重度 | 描述 | 期望修复 -->
<!-- 评审方法：沿整条路径（输入 → 调用方 → 状态 → 副作用 → 远端）；grep 同形问题的兄弟位置；
     评审者只读，不在共享检出里跑会写盘的构建 / 测试（用 --check-only 或独立 worktree）；
     发现的教训追加到 docs/lessons.md（规则 + 证据 + Seen N×）。 -->

## 4. 非阻塞备注

## 5. 结论

<!-- 通过 / 有条件通过（列出条件）/ 打回 -->
