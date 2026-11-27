---
description: "通过声明式 preset 选择 Agent 的工具、提示词和技能。同一进程可以运行多种组合。配置失败会显示在列表中；现有 Agent 保留已经使用的组合。"
kind: "package-reference"
---

# @deepseek-ai/dsh-agent-preset-registry

[English](README.md) | 中文

## 概述

通过声明式 preset 选择 Agent 的工具、提示词和技能。同一进程可以运行多种组合。配置失败会显示在列表中；现有 Agent 保留已经使用的组合。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与待办](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

### 最小配置

```yaml
- id: agent-preset-registry
  name: '@deepseek-ai/dsh-agent-preset-registry'
  config:
    default: standard
- id: preset-standard
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: standard
    plugins: []
```

| 字段 | 默认值 | 含义 |
|---|---|---|
| `default` | 必填 | 未显式指定时使用的 preset ID |

Web 内置定义来自 `dsh-web-app` bundle。定义使用普通插件行；注册表不扫描目录，也不接受 preset 路径。`agent-preset-registry` 条目的 volatile 字段 `selectedDefault` 保留用户默认值，新会话优先使用它而不是部署 `default`。profile patch 仍可能带有已废弃的 `modeSelectionEnabled` 字段；注册表未声明该字段，既不读取也不重写它。

注册表不写入任何声明。`read` Remote 把一条声明的子插件列表按 entry-list YAML 方言（含 `!!js` 条件）渲染回来，供客户端展示 preset 的组成；没有任何接口接受 YAML 写回。新建 preset 或覆盖内置 preset 都是 bundle 补丁：插入一行 `@deepseek-ai/dsh-agent-preset`，或按该行 id 写覆盖补丁，再用 `plugin_manager` 安装到 profile；创造模式在对话中编写这类 bundle。

### 委派选择

注册表持有模型可以指名的 roster，以及会话允许模型委派到其中哪些 preset 的持久记录。`delegationMenu()` 按 roster 顺序列出声明中含 `model` 受众的已注册 id；委派工具会把该列表与部署的委派上限和会话的选择取交集。`delegationFor(session)` 以分离副本读取会话已提交的选择，会话从未提交时返回 `null`。

`selectDelegation(session, presets, source)` 追加仅日志事件 `agent-preset/delegation-selection` 来提交完整集合，整体替换此前的选择；`source` 记录选择来自人类界面还是智能体。`delegationFor` 的三种答案代表不同事实：`null` 表示会话从未选择，这是部署菜单唯一可以代为回答的情况；`[]` 表示会话选择不委派给任何 preset，任何部署菜单都不得覆盖；列表则正是模型可以指名的集合。该决定属于会话的空白窗口，首个回合即关闭该窗口，只有一个例外：记录的选择没有指名任何提供给它的 id 的会话，可以在首个回合之后再次选择。该选择让会话完全无法委派，而后来的选择是唯一的出路。判定所用的供给，是它日志记录的上限经本 roster 收窄后的集合，因此 roster 的变化与上限的变化会以同样方式让会话搁浅。

选择只接受本注册表声明了 `model` 受众的 id。未声明的 id 以 `agent-preset/not-found` 拒绝；重复的 id，或声明中不含该受众的 id，以 `agent-preset/invalid` 拒绝；会话开始后的任何调用以 `agent-preset/locked` 拒绝，除非记录的选择如上述般搁浅。后来的选择会作为携带其 `source` 的新事件追加；它绝不重写先前的记录。自身未提交选择的子 Agent 继承父级的选择，且只作为收窄：子级可以指名的 preset 少于其自身上限允许的数量，绝不会超出。

`agentPresetDelegation` 投影仅存在于 Host。它为会话把关委派工具的执行，不发布给客户端。

本包还声明仅日志事件 `agent-preset/delegation-ceiling` 及其仅存在于 Host 的 `agentPresetDelegationCeiling` 投影。会话在该事件中记录自己创建时的部署上限，只记录一次，并带上 roster 拒绝的上限 id；缺失表示部署未配置任何上限，也就不加限制，而第一条记录生效，因此恢复的会话保留它开始时使用的上限。`delegationCeilingOf(handle, session)` 读回它，`dsh-tool-subagent/delegation-ceiling-settings` 在会话创建时追加它。该事件在读取时是必需的，不可忽略：早于该类型的读取方会拒绝该会话，而不是跳过这条记录。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节 — 点击展开</summary>

每个声明在启动时创建注册表拥有的 scope 和内存 Loader 树。更新或移除声明会让旧代际退役；Agent、子 Agent 和临时历史读取各自持有引用，最后一个引用释放后才销毁插件树。插件注册继承 preset scope，Agent scope 的父链接决定可见性；Agent loop 仍由宿主共享。

preset 的服务提供方及其消费方必须共享同一个 `cordis:group` 隔离 realm。条目局部隔离不会沿 Agent 注册 scope 传播：组外的普通 Context 查找（包括 `agent.ctx`）仍选择 Host realm。`agentPresets.serviceFor()` 显式检查保留的组合，不改变普通服务查找。

激活审计检查导入失败、缺失服务和向全局泄漏的服务。导入失败、激活失败和泄漏会拒绝挂载。等待 Host 服务的行保持挂载，每次读取和绑定都在 Host Loader 树结算后重新审计，因此启动顺序不决定结果。失败只禁用该定义的新绑定。`presetForSession(session)` 同步读取最新记录的预设 ID，未记录时返回 null。会话日志保存 preset ID 和空白会话的切换记录；重启恢复使用该 ID 的当前定义，缺失时拒绝恢复。若空白会话已记录所请求的 preset 且正运行其当前版本，`select` 不做任何改动，也不追加切换记录或触发 `tools/change`。

`inspectCompositions()` 读取本注册表仍保留的全部代际；传入 Agent 上下文时只选择它绑定的精确代际，在此没有绑定时返回空列表。每个 `AgentPresetInspection` 包含 preset ID、纯数据形式的活动模块引用及解析基址，以及泄漏的服务名。检查器查询运行中的服务，而不是模块级挂载表；结果不包含 Loader 树或 fiber。这些记录定义在 [composition-inventory.ts](src/composition-inventory.ts) 中。

| 文件 | 职责 |
|---|---|
| [index.ts](src/index.ts) | 注册、代际与 Agent 绑定 |
| [session.ts](src/session.ts) | preset、委派选择与委派上限的事件和投影 |
| [mount.ts](src/mount.ts) | 隔离插件树与激活审计 |

</details>

<a id="further-exploration"></a>
## 延伸阅读

- [Scope](../../core/scope/README.zh.md) — 注册隔离。
- [Agent](../../core/agent/README.zh.md) — 会话运行时。
- [Cordis](../../../docs/cordis-primer.zh.md) — 插件配置与生命周期。

<a id="model-experience"></a>
## 模型体验

### Preset 选择

#### 模型看到的内容

没有直接内容：所选 preset 的 `plugins` 拥有模型可见的工具和提示词片段。委派选择与上限记录仅写入日志，从不进入模型历史；它们对模型可见的唯一影响是该会话的委派工具接受哪些 `agent_preset` 值。

#### Token 影响

本包自身没有；每个挂载的 `plugins` 行声明自己的工具和片段。

#### KV Cache effect

已有 Agent 保留插件和提示词。新 Agent 从当前定义构建前缀。

## 已知限制与待办

<a id="known-limitations-and-deferred-work"></a>

- preset 不是安全沙箱：YAML 及插件可以执行 Host 代码。用户覆盖替换完整子插件列表，不自动合并内置列表的未来更新。进程退出后不保存旧代际的插件实现。
- 已保存的默认值不校验受众。直接写入 `agent-preset-registry` settings 命名空间的 `selectedDefault` 会直接生效，不会重新读取该 preset 的受众；Settings 界面和客户端 store 会在写入前拒绝仅限模型的默认值。
- 没有已发布的客户端写入委派选择。`selectDelegation` 在 `packages/` 中除测试外没有调用方；把子 Agent 编辑器从面板实验提升到 Web 启动区块仍属待办。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
