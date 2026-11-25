# Agent Note：Agent preset 委派选择

Status: implemented

[English](2026-11-25-agent-preset-delegation-selection.md) | 中文

## 问题

preset 声明一个 Agent 的组装，每个会话指明它运行哪一个。这套词汇无法回答两个问题：人可以以哪些 preset 启动会话，以及会话的模型可以把哪些 preset 命名为委派目标。第二个问题比部署 roster 更窄——会话可能希望给自己的子级提供比部署声明更少的目标——而此前没有任何持久记录保存这一收窄。

## 决定

该选择属于 preset 注册表，即仅日志事件 `agent-preset/delegation-selection`，它携带完整的已选 id 列表，以及选择来自人类界面还是智能体。这些 id 就是 preset id；注册表已经持有 roster 和每个会话一份的投影，若在委派工具里再设一个所有者，就得读取同一份 roster 并重复同一套按会话折叠。`delegationMenu()` 从 roster 公布部署上限，`selectDelegation()` 提交会话的集合，`delegationFor()` 以分离副本读回它供工具的执行路径使用。声明上的 `audience` 说明谁可以选择某个 preset：`user` 供人启动会话，`model` 供模型命名委派目标，省略即两者。

会话的选择是其工具上限的收窄，以交集方式生效，因此绝不会启用部署未提供的 id。自身未提交选择的子 Agent 以 `source: 'agent'` 记录父级的列表；交集让子级自己的上限保持权威，因此继承只会收窄，绝不会放宽。

## 为什么工具 schema 公布部署上限

`agent_preset` 参数列出 id，而工具定义的 `parameters` 是静态的。一份注册服务于共享该 preset 代际的每个会话，因此按调用会话构建的 schema 必须逐会话生成——工具注册表不提供这一点，而且它会在每次选择时让该代际上所有会话的共享前缀失效。schema 因此携带上限，会话的选择在执行路径中生效：有效集合是上限先与注册表面向模型的菜单取交集，再与会话的选择取交集。

这样做的代价是 schema 可能指名会话已收窄掉的 id；该调用会被拒绝，并在信息中指明会话的选择。改为隐藏工具会在两方面更糟：没有任何声明可委派的上限会让委派静默消失，而不是报告这些 id；而系统提示中的委派指导会列出可见工具，隐藏工具会在不说明原因的情况下丢掉该指导。

## 为什么空选择与从未选择不同

空选择与没有选择是不同的事实，投影把二者分开：会话提交空集合后 `delegationFor` 返回 `[]`，从未提交时返回 `null`。`null` 是部署菜单唯一可以代为回答的状态，因为会话没有表达任何内容，部署默认值是最诚实的解读。`[]` 是一项决定——本会话不委派给任何 preset——任何部署菜单都不得覆盖。把二者合并会让「不委派给任何目标」与「尚未被询问」无法区分，结果要么复活会话已拒绝的委派，要么在无人选择前就禁用它。

## 为什么延续的组合不是选择

受众规则只回答一个问题：人是否可以用这个 preset 启动会话。复现会话已在运行的组合的机制并不是在回答它。Schedule 用发起会话自己的 preset 预留提醒会话，因此在那里执行该规则会拒绝任何「preset 无人可选」的会话所安排的提醒，而调用方无法说明自己指的是哪一种事实。因此两种事实各有入口：`create` 与 `select` 执行规则，而非远程的 `createCarried` 与 `selectCarried` 在同样的空白窗口、同样的按 Agent 串行化和同样的日志记录下复现组合。让延续入口留在远程面之外，正是让该规则没有 wire 旁路的原因。Webhook 出于同样的理由留在规则之外：它的 preset 来自部署编写的规则，而不是人在选择组合。

## 备选方案

把选择留在委派工具中被否决：id 命名的是 preset，roster 位于注册表，而工具仍需要注册表的按会话状态，同一个事实会有两个所有者。把选择编码进工具的 `parameters` 因上述原因被否决。在有效集合为空时隐藏工具被否决，因为它无法区分不可用的部署上限与会话的明确拒绝。把空选择当作「没有选择」被否决，因为它会把恢复或分叉的会话静默放宽回部署菜单。

## 影响

收窄是持久的，能经受恢复与分叉；该事件是必需的而非可忽略的，因此无法解释它的读取方会拒绝该日志，而不是重建一个委派集合不同的会话。schema 在每个会话中都公布上限，`agent_preset` 的拒绝信息区分「本会话把它收窄掉了」与「本部署无法委派它」。

仍有一处缺口：直接写入 `agent-preset-registry` settings 命名空间的 `selectedDefault` 会在不校验受众的情况下决定部署默认值。设置界面与客户端 store 会在写入前拒绝仅限模型的默认值，`select` 也会为人类界面拒绝不含 `user` 的 preset，但命名空间本身不校验这些。

另一处缺口是编辑选择的产品界面。没有任何已发布的客户端写入委派选择，因此 `selectDelegation` 在 `packages/` 中除测试外没有调用方，面板实验是它唯一的编辑入口。机制本身不依赖它也能完整工作——从未选择的会话遵循部署菜单——把子 Agent 编辑器提升到 Web 启动区块仍属待办。

## 测试

`pnpm exec vitest run packages/preset/agent-preset-registry` 覆盖注册受众、选择状态、拒绝与继承，`packages/preset/agent-preset-registry/src` 的逐文件覆盖率为 100%。`packages/subagent/tool-subagent/tests/delegation-policy.spec.ts` 与 `preset-selection.spec.ts` 覆盖上限交集与两种拒绝措辞；`packages/api/session-controller/tests/session-presets.host.spec.ts` 覆盖创建漏斗，`packages/schedule/schedule/tests/targets.spec.ts` 覆盖延续的 preset 跨越创建边界。读取方准入由 `packages/session/session-persistence/tests/storage-contract.spec.ts` 与 `packages/session/session-persistence-jsonl/tests/current-event-admission.spec.ts` 覆盖。

没有任何录制会话快照覆盖该选择：没有已提交的日志携带 `agent-preset/delegation-selection`，因此重放通道原样复现；要录制一个提交选择的用例需要 key。

## 相关

- [声明式 Agent preset](../architecture/2026-09-18-declarative-agent-presets.zh.md)——注册表、其声明与代际持有。
- [独立 spawn preset 选择与恢复](2026-09-20-spawn-agent-preset-selection.zh.md)——子级运行哪个 preset；本备注决定会话提供哪些 preset 作为委派目标。
- [preset 拥有的子 Agent 组装](../simplification/2026-10-09-preset-owned-subagent-composition.zh.md)——preset 仍是子级 persona 与工具的唯一来源。
