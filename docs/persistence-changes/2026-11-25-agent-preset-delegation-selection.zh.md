---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-11-25-agent-preset-delegation-selection

[English](2026-11-25-agent-preset-delegation-selection.md) | 中文

## 概述

新增必需的仅日志 Session 事件 `agent-preset/delegation-selection`，记录会话允许模型委派时可选用的完整预设集合，以及该选择来自人类界面还是智能体。格式版本仍为 4。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-11-25-agent-preset-delegation-selection
baseline: false
changes:
  - root: "event:agent-preset/delegation-selection"
    previous: null
    after: "e9f986aa4dcf75166540d8c308bca291b4c98c75307525bc36c708e6e3bfc2c3"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有日志仍然有效：从未提交该事件的会话将 `agentPresetDelegation` 折叠为 null，即部署菜单仍可代为回答的状态，已写入日志的含义不变。早于本次改动的 harness 会拒绝解释包含 `agent-preset/delegation-selection` 的日志，因为该类型不在其已知事件集合中，且不携带 `ignorable` 标记；对于新的必需类型，这种拒绝是已声明的行为，也正是它阻止恢复或分叉的会话悄然放宽到从未选择过的委派集合。现有判别式、schema 字段与表面操作均未改变，因此写入方版本号不上调。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/session/session-persistence/tests/storage-contract.spec.ts packages/session/session-persistence-jsonl/tests/current-event-admission.spec.ts：22 个测试通过（覆盖两个读取方向）。pnpm exec vitest run packages/preset/agent-preset-registry --coverage --coverage.include='packages/preset/agent-preset-registry/src/**/*.ts'：68 个测试通过，其中 tests/delegation.spec.ts 有 18 个。packages/preset/agent-preset-registry/src 逐文件覆盖率：语句、分支、函数、行均为 100%（preset.ts 仅声明类型）。

<a id="dev-note"></a>
## 开发备注

无。
