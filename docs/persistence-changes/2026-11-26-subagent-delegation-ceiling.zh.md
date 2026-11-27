---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-26-subagent-delegation-ceiling

[English](2026-11-26-subagent-delegation-ceiling.md) | 中文

## 概述

新增一个仅入日志的会话事件 `agent-preset/delegation-ceiling`，记录会话创建时所属的委派上限，以及预设名册拒绝的上限 id。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-26-subagent-delegation-ceiling
baseline: false
changes:
  - root: "event:agent-preset/delegation-ceiling"
    previous: null
    after: "79bd5a2fbf8ae4cb95b92474a70b3a60041d01f3070ac555b93b9cab862c4289"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

同一版本。该事件作为必读成员加入 `SessionEventMap`，因此早于它的读取器会拒绝该会话，而不是跳过这条记录，因为 `Session.append` 不会为映射内事件设置 `ignorable` 标记。没有该记录的会话是在无上限的情况下创建的，不施加任何限制。旧版本不写入此事件，因此除本版本写入的会话外，历史记录双向可读。

<a id="verification"></a>
## 验证

`node --import tsx/esm scripts/gen-persistence-catalog.ts --check` 报告目录已是最新。`node --import tsx/esm scripts/persistence-changes.ts --check` 报告所有根均已匹配。`./node_modules/.bin/vitest run packages/preset/agent-preset-registry packages/subagent/tool-subagent` 覆盖声明、投影与拒绝载荷。

<a id="dev-note"></a>
## 开发备注

无。
