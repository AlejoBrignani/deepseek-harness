---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-20-skill-selection-event

[English](2026-11-20-skill-selection-event.md) | 中文

## 概述

新增必需的仅日志 Session 事件 `skill/selection`，记录会话完整的已选技能名，以及该选择来自人类界面还是智能体。格式版本仍为 4。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-20-skill-selection-event
baseline: false
changes:
  - root: "event:skill/selection"
    previous: null
    after: "d7cfc2c2eeba7def2940be14bf27e7e4aadcd4ccaa8c6ede86ae1a2d93cf7e6f"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有日志仍然有效：从未提交该事件的会话折叠为空选择，已写入日志的含义不变。早于本次改动的 harness 会拒绝解释包含 `skill/selection` 的日志，因为该类型不在其已知事件集合中，且不携带 `ignorable` 标记；对于新的必需类型，这种拒绝是已声明的行为。现有判别式、schema 字段与表面操作均未改变，因此写入方版本号不上调。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/session/session-persistence/tests/storage-contract.spec.ts packages/session/session-persistence-jsonl/tests/current-event-admission.spec.ts：22 个测试通过（覆盖两个读取方向）。pnpm exec vitest run packages/skill/skill：109 个测试通过。packages/skill/skill/src 逐文件覆盖率：语句、分支、函数、行均为 100%。

<a id="dev-note"></a>
## 开发备注

无。
