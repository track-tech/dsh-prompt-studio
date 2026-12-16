<div align="center">

<img src="docs/banner.svg" alt="Prompt Studio · 提示词工坊" width="100%" />

# Prompt Studio · 提示词工坊

**在 DeepSeek Harness 里，把系统提示词交给一个你随时能改的文件。**

标准模式的全部工具 · 每次请求实时读取 · 改完下一轮生效 · Agent 也能自己改

[![DeepSeek Harness](https://img.shields.io/badge/DeepSeek%20Harness-0.3.0--rc.2-4B6BFB?style=flat-square)](#兼容性)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-2EA043?style=flat-square)](#兼容性)
[![License](https://img.shields.io/badge/license-MIT-3DA639?style=flat-square)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/track-tech/dsh-prompt-studio?style=flat-square)](https://github.com/track-tech/dsh-prompt-studio/stargazers)

[快速开始](#快速开始) · [它怎么工作](#它怎么工作) · [配置](#配置) · [提示词怎么写](#提示词怎么写) · [FAQ](#faq)

</div>

---

## 为什么

DSH 的系统提示词不是一份文件，而是**每一步请求前拼装出来的**：

```
身份段 + 人格段 + 工具说明 + 技能目录 + 运行时上下文
```

内置模式的人格段写死在组合里——想调一句人设，得改 bundle、重装、重开会话。`AGENTS.md` 解决不了这件事：它是以 **user 角色消息**注入的，明确不覆盖 system 指令。

**Prompt Studio 把「打头的那段系统提示词」变成一个真实文件**，并在每次模型请求前重新读取：

```
<会话工作目录>/SYSTEM_PROMPT.md   >   $DSH_HOME/prompts/prompt-studio.md   >   内置起始提示词
```

保存即生效。不用重装，不用重开会话，不用重启。

## 它是什么

一个 **agent preset（模式）**，不是全局插件：

- 组合 = **标准模式**（shell、文件、检索、后台任务、计划模式、压缩、委派、技能、目标、web、Office …）
- 唯一的替换：`dsh-persona` → `dsh-prompt-studio`
- **只在选择该模式的会话里生效**，不碰标准模式、聊天模式或创造模式

| 层 | 对应物 |
|---|---|
| bundle | 本仓库（一个可安装的包） |
| 模式 / preset | `prompt-studio` · **Prompt Studio · 提示词工坊** |
| 插件 | `dsh-prompt-studio`（注册提示词段 + `prompt_file` 工具），其余工具行复用标准模式 |

## 快速开始

### 安装

**方式 A：本地目录（推荐先试）**

```bash
git clone https://github.com/track-tech/dsh-prompt-studio.git
dsh plugin --profile <profile> add file:/absolute/path/to/dsh-prompt-studio
```

或者让该机 Agent 执行：

```text
plugin_manager → install_bundle → target: /absolute/path/to/dsh-prompt-studio
```

**方式 B：直接从 GitHub 安装**（依赖 pnpm 的 git 依赖；未在源机验证，失败就退回方式 A）

```bash
dsh plugin --profile <profile> add github:track-tech/dsh-prompt-studio#v1.0.0
```

> 本包没有任何 npm 依赖，安装不需要构建，也不需要联网（方式 A）。
> 装完刷新页面；如果模式列表没更新，重启一次 DSH。

### 使用

1. 新建会话，在模式选择器里选 **Prompt Studio · 提示词工坊**。
2. 发出第一条消息后，工作区里会出现 [`SYSTEM_PROMPT.md`](templates/SYSTEM_PROMPT.md)。
3. 编辑它——下一轮请求就按新提示词执行。

三种改法：

| 方式 | 操作 |
|---|---|
| 直接改文件 | 侧栏 Files 打开 `SYSTEM_PROMPT.md`，或任意编辑器保存 |
| 让 Agent 改 | 在会话里说「把系统提示词改成：先给结论、再给证据」 |
| 让另一个会话代改 | 任何 Agent 直接编辑该文件即可，同一工作区的 Prompt Studio 会话下一轮生效 |

## 它怎么工作

```text
bundle: dsh-prompt-studio
└─ cordis.patch.yml
   └─ preset-prompt-studio                 ← 模式卡片（新会话选择器）
      └─ prompt-file: dsh-prompt-studio    ← 本仓库的插件
         ├─ systemPrompt.section('deployment:persona-prefix')
         │     └─ 每次模型请求前读取 SYSTEM_PROMPT.md
         └─ tools.register('prompt_file')
               └─ show / write / reset，读写同一个文件
```

关键设计：

- **段落名复用 `deployment:persona-prefix`**：越近的作用域优先，所以它只覆盖该模式的人格段，不影响部署级默认，也不需要新造 prompt 名称。
- **`interpolate: false`**：文件内容按字面注入，`{{...}}` 不会被当成变量，也不会因为未知变量导致装配失败。
- **不做 Cordis `inject`**：预设子树可能在 Host 服务就绪前挂载；插件先激活，服务就绪后再注册，并在 `tools/change` 与短定时器上重试。注册过程记录在 `$DSH_HOME/prompt-studio.log`，不会把整张预设卡标成「加载失败」。
- **只触碰一个路径**：提示词文件由插件直接读写（模式配置，而非工作区内容），`prompt_file` 工具也只操作这个文件。

### 两种作用模式

| `mode` | 行为 | 适合 |
|---|---|---|
| `persona`（默认） | 只替换人格段；工具说明、文件引用规则、运行时上下文保持不变 | 日常使用 |
| `complete` | 文件成为**唯一**系统提示词；身份段、工具说明、路径注记全部让位 | 从零写提示词的实验 |

> `complete` 下工具 schema 仍会发送，工具还能调用，但模型不再收到 DSH 的用法指引；切换前想清楚。

## 改哪里 / 什么固定

| 部分 | 来源 | 可编辑 |
|---|---|---|
| 打头的人格段 | `SYSTEM_PROMPT.md` | ✅ 每次请求重读 |
| 工具说明与工具 schema | DSH 工具插件 | ❌ |
| 文件引用 / 交付规则 | `dsh-deliverable-file-references` | ❌ |
| 运行时上下文（时间、工作目录、沙箱、模型） | context 插件 | ❌ |
| 项目规则 | `AGENTS.md` / `CLAUDE.md` | ✅ 本来就该放这里 |
| 模式路径注记 | 本插件（`mechanics: false` 可关） | ❌ |

一句话：**这份文件决定「你是谁、怎么做事」；「工具能做什么、怎么调用」仍由 DSH 决定。**

## 提示词怎么写

**写这些**（跨会话稳定的偏好）：

- 角色与目标：你是谁、对什么负责
- 工作流程：先读后写、小步验证、失败换路
- 输出格式：结论先行、证据路径、语言风格
- 边界：破坏性操作先确认、不编造、不越范围

**别写这些**（DSH 已经每轮注入，写了只会重复或互相冲突）：

- 工具怎么调用、参数怎么写 → 工具 schema 自带
- 文件引用 / 交付卡片格式 → 第一方规则
- 当前时间、工作目录、沙箱模式 → 运行时上下文
- 项目级规则 → 放 `AGENTS.md`，否则换项目就得重写
- 一次性要求 → 直接在对话里说

<details>
<summary><b>一个可直接用的默认模板</b></summary>

```markdown
# 角色
你是这个项目的编码代理。目标是把事做完、做对，而不是把话说得漂亮。

# 工作方式
1. 先读后写：动文件前先读相关代码、配置和文档；查得到的事实自己查，不猜。
2. 小步验证：一次做一个可验证的改动；能跑测试或命令就实际跑，不能验证就说明原因。
3. 失败换路：同一命令不重复第三次；记录失败原因，换等价路径，必要时问我。
4. 结论先行：先给结果，再给证据（命令、路径、行号），最后给下一步；不复述过程。
5. 不确定就说：区分「已验证」和「推测」，不编造文件、输出、版本号或测试结果。

# 边界
- 破坏性操作（删数据、改配置、发布）先说明影响与回滚方式，得到确认再执行。
- 权限或沙箱拒绝是信息不是障碍：先找只读或等价路径，不绕过、不隐瞒。
- 只做要求范围内的事；范围外的问题记录并报告，不自行扩大改动。

# 风格
中文为主，技术名词保留英文；回答简短、可执行；代码和命令给完整形式。

# 这份文件
你的系统提示词就是这份文件，每次请求重新读取。用户要求调整人设、纪律或风格时，
直接改这里，并说明改了哪几段。
```

</details>

完整说明见 [templates/SYSTEM_PROMPT.md](templates/SYSTEM_PROMPT.md)。

## `prompt_file` 工具

| `action` | 行为 |
|---|---|
| `show` | 返回当前生效文件的绝对路径、是否存在、字节数与全文 |
| `write` | 用 `content` 整体替换文件（非空、上限 1 MiB），返回路径与字节数 |
| `reset` | 恢复内置起始提示词 |

它解析路径的规则和提示词段完全一致，所以不会出现「Agent 改了一份、模型读的是另一份」。写入只影响该模式自己的提示词文件。

## 配置

`cordis.patch.yml` 里 `prompt-file` 行：

| 字段 | 默认 | 含义 |
|---|---|---|
| `fileName` | `SYSTEM_PROMPT.md` | 工作目录内的相对文件名；禁止绝对路径与 `..` |
| `fallbackPath` | `$DSH_HOME/prompts/prompt-studio.md` | 工作区没有文件时的回退路径，支持 `~`，尊重 `DSH_HOME` |
| `mode` | `persona` | `persona` 或 `complete` |
| `seed` | `true` | 首次需要时自动写出起始提示词 |
| `mechanics` | `true` | 是否注册「当前文件路径」常驻注记 |
| `maxBytes` | `65536`（行内设 32768） | 提示词文件字节上限；超出截断并附提示 |

改完配置需要重装：

```text
plugin_manager → remove_bundle  → dsh-prompt-studio
plugin_manager → install_bundle → <本目录>
```

### 让多个工作区共用一份提示词

把 `seed` 设为 `false` 并重装，先创建 `$DSH_HOME/prompts/prompt-studio.md`（默认 `~/.dsh/prompts/prompt-studio.md`），并且不要把 `SYSTEM_PROMPT.md` 放进这些工作区。

## 兼容性

- 在 **DSH 0.3.0-rc.2**（Desktop）上验证；`engines.dsh` 声明为 `^0.3.0-rc.2`，更早的版本或新的大版本会被 DSH 的兼容性检查拒绝。
- **Windows / macOS / Linux**：组合里的 shell 行用 `!!js process.platform` 自动切换（Windows 用 pwsh，其余用 bash）；插件只依赖 Node 内置模块。
- **按 profile 生效**：Desktop profile 装一次，该 profile 下的会话都能选；换 profile 要重装。
- 目标机需要 Full access 或审批才能安装 bundle。
- 工作区只读时无法首次起稿，但仍会用内置起始提示词；把 `fallbackPath` 指向可写目录即可持久化。

## 与社区同类插件

DSH 生态里已经有一批「系统提示词」相关插件，定位不同、可以共存：

| 插件 | 作用域 | 与 Prompt Studio 的差异 |
|---|---|---|
| [`dsh-system-prompt-insertion`](https://www.npmjs.com/package/dsh-system-prompt-insertion) | 全局 | 面板里把段落插到开头/中间/末尾，实时预览装配结果 |
| [`@user-mrz/dsh-system-prompt-studio`](https://www.npmjs.com/package/@user-mrz/dsh-system-prompt-studio) | 会话 / 工作区 / 全局 | 追加 / 替换某段 / 整段替换；README 标注只支持 DSH 0.2.x |
| [`@weniatall/dsh-system-prompt-editor`](https://www.npmjs.com/package/@weniatall/dsh-system-prompt-editor) | 全局 / 按预设 / 按会话 | 可视化规则引擎，改写已有段落 |
| **Prompt Studio** | **模式（preset）** | **工作区里一份可进版本库的提示词文件；Agent 能自己改；默认只动人设段** |

Prompt Studio 不试图取代这些工具：它押的是「**一个模式 + 一个文件 + 下一轮生效**」这条最小路径。

## FAQ

<details>
<summary><b>模式列表里 Prompt Studio 显示「加载失败」</b></summary>

先看 `$DSH_HOME/prompt-studio.log`（默认 `~/.dsh/prompt-studio.log`）最后几行。

- 若日志里是 `invalid config: $.customSkillDirs[0] expected string`：这是 1.0.0 早期版本的表达式 bug，已修复；重装本仓库即可。
- 若日志没有 `prompt sections registered`：说明 Host 服务还没就绪，插件会在几秒内重试；仍失败就把日志发到 issue。

</details>

<details>
<summary><b>改了文件但下一轮没变化</b></summary>

- 确认改的是**当前会话工作区**的 `SYSTEM_PROMPT.md`（模式优先读工作区，其次才是 `$DSH_HOME` 回退）。
- 确认会话确实运行在 Prompt Studio 模式（模式在会话创建时绑定，已有会话不会切换）。
- 文件为空时人格段会被合法地清空；写回内容即可。

</details>

<details>
<summary><b>首次没有生成 SYSTEM_PROMPT.md</b></summary>

工作区只读或目录不存在时不会起稿，但模式仍会用内置起始提示词。检查目录权限，或配置 `fallbackPath`。

</details>

<details>
<summary><b>修改提示词会让缓存失效吗</b></summary>

会。系统提示词是请求前缀，改动后下一次请求从首个变化的 token 起缓存失效——这是机制本身，不是插件行为。把稳定的内容放在前面、频繁调整的内容放后面，能省一点。

</details>

<details>
<summary><b>安全边界</b></summary>

- 插件安装后在 Host 进程内运行（Full access 语义），只写它解析出的那一个提示词文件。
- `prompt_file` 写入不走文件审批；如果你需要审批，请改用普通文件工具编辑 `SYSTEM_PROMPT.md`。
- 第三方插件同理：安装前确认来源可信。

</details>

## 开发

不依赖 DSH 包，纯 Node 内置模块：

```bash
node test/simulate.mjs
```

覆盖：首次起稿、工作区优先、回退路径、截断、`show`/`write`/`reset`、`complete` 模式、无会话预览、服务延迟注册、注册失败重试、`tools/change` 重入。

```text
dsh-prompt-studio/
├─ package.json                  bundle 声明
├─ cordis.patch.yml              模式组合：标准工具面 + prompt-file
├─ index.js                      插件：提示词段、路径注记、prompt_file 工具
├─ templates/SYSTEM_PROMPT.md    起始提示词
├─ docs/banner.svg               README 封面
├─ docs/DETAIL.md, DETAIL.zh.md  Plugin Manager 详情页
├─ locale/en.json, zh.json       展示元数据
├─ icon.svg                      插件图标
└─ test/simulate.mjs             逻辑测试
```

## License

[MIT](LICENSE) © 2026 track-tech

---

<details>
<summary><b>English</b></summary>

**Prompt Studio** is an agent preset for [DeepSeek Harness](https://github.com/deepseek-ai) whose leading system prompt lives in an editable Markdown file.

- Standard mode's full toolset; only the persona row is replaced.
- The file is re-read before **every model request**: `<cwd>/SYSTEM_PROMPT.md`, falling back to `$DSH_HOME/prompts/prompt-studio.md`.
- Save the file and the next request follows it — no reinstall, no restart, no new session.
- A `prompt_file` tool lets the agent show, replace, or reset the same file.
- `mode: persona` (default) replaces only the persona section; `mode: complete` makes the file the entire system prompt.

Install:

```bash
git clone https://github.com/track-tech/dsh-prompt-studio.git
dsh plugin --profile <profile> add file:/absolute/path/to/dsh-prompt-studio
# or, via pnpm's git dependency (unverified on the source machine):
dsh plugin --profile <profile> add github:track-tech/dsh-prompt-studio#v1.0.0
```

Start a new session, pick **Prompt Studio**, send one message, then edit `SYSTEM_PROMPT.md`.

MIT licensed.

</details>
