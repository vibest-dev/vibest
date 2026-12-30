[English](README.md) | 简体中文

# <img src="apps/vibest-web/public/icon-192.png" width="36" align="top" alt="" /> Vibest

**Claude Projects 和 Cursor Projects 的开源替代。**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/v-dark.svg" />
  <img src="docs/images/v-light.svg" width="380" align="right" alt="18 个方块拼成的 V，Vibest 的标志。其中五个方块上是 Claude Code、Grok Build、Pi、Antigravity 和 OpenCode 的图标。" />
</picture>

本地优先，你现有的 Coding Agent 直接就能用。

你只需要跟一个 Agent 对话。它会规划工作，再启动其他 Agent：Claude Code、Grok Build、Pi、Antigravity 或 OpenCode。它们互相发消息，直到把活干完。项目始终留在你自己的电脑上，不需要 Vibest 账号，也没有 Vibest 云服务。<br clear="right" />

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/desktop-narrow-dark.png" />
  <source media="(max-width: 600px)" srcset="docs/images/desktop-narrow-light.png" />
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/desktop-dark.png" />
  <img src="docs/images/desktop-light.png" alt="一家植物商店的三个项目。在打开的对话里，Claude Code 启动了六个 Agent：一个已完成，四个在工作，还有一个在问你送货日期该显示在哪里" />
</picture>

<sub>桌面客户端，目前还不能下载。</sub>

## 快速开始

需要 macOS 或 Linux，且已安装并登录上面任意一个 Coding Agent（Pi 需要 0.84.3 或更新的版本）：

```sh
curl -fsSL https://vibest.dev/install.sh | sh
```

然后进入你想工作的文件夹，运行：

```sh
vibest
```

<details>
<summary>如果装完后终端找不到 <code>vibest</code>，把对应你的 shell 的这一行粘贴进去，然后新开一个终端</summary>

| Shell           | 这一行                                                           |
| --------------- | ---------------------------------------------------------------- |
| zsh             | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc`        |
| Linux 上的 bash | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc`       |
| macOS 上的 bash | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bash_profile` |
| fish            | `fish_add_path "$HOME/.local/bin"`                               |

</details>

<details>
<summary>也可以用 npm 或 Bun 安装</summary>

```sh
npm i -g @vibest/cli
```

```sh
bun add -g @vibest/cli
```

</details>

每个问题直接按回车；如果问要打开哪个 Coding Agent，选你在用的那个。如果 Claude Code 问 Trust this folder?，选 Yes，直接按回车会选中 No。打开后，对它说：

```text
用 Vibest 启动两个 Agent，让它们只读这个项目：一个弄清楚项目是怎么组织的，另一个弄清楚怎么上手。等两个都汇报完，给我一份简短总结。
```

Agent 执行 shell 命令前不会先询问你，也没有沙箱。请选一个你放心让 Agent 独自工作的文件夹。如果是 Git 仓库，Agent 启动其他 Agent 前，仓库里至少要有一次提交。每个新启动的 Agent 默认有自己的 worktree。如果不是 Git 仓库，所有 Agent 和你共用同一份文件。[入门指南](docs/getting-started.md)（英文）里说明了接下来会看到什么、下一步可以做什么。

### 或者让你的 Coding Agent 来安装

```text
阅读 https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md 并按里面的步骤在这台机器上安装 Vibest，然后告诉我怎么开始用。
```

### 在 Herdr 应用里使用

如果你在用 [Herdr 应用](https://herdr.dev)，在里面打开一个项目，把同一行话粘贴给你的 Coding Agent：

```text
阅读 https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md 并按里面的步骤在这台机器上安装 Vibest，然后告诉我怎么开始用。
```

它会顺便把 Vibest 布局加进应用并切换过去：左边是你的项目，中间是你和 Agent 的对话，右边是它启动的 Agent 和项目的 issue。

<picture>
  <source media="(max-width: 600px) and (prefers-color-scheme: dark)" srcset="docs/images/layout-narrow-dark.png" />
  <source media="(max-width: 600px)" srcset="docs/images/layout-narrow-light.png" />
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/layout-dark.png" />
  <img src="docs/images/layout-light.png" alt="同一个对话和同样六个 Agent，在 Herdr 应用里" />
</picture>

<sub>同一个项目，在 Herdr 应用里。</sub>

你自己的布局不会变。想换回去，打开侧边栏底部齿轮里的设置，在 **Look** 里点它就行。

## 工作方式

Agent 之间用和你一样的 `vibest` 命令互相指挥：

```sh
vibest run --harness grok --title '修复不稳定的登录测试' -- '找出登录测试时好时坏的原因并修好'
vibest send ses_7f3a -- '只在 Linux 上失败'
vibest result ses_7f3a
vibest handoff ses_7f3a --harness claude   # 同一个会话、同一个文件夹，换一个 Coding Agent
```

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/talk-dark.svg" />
  <img src="docs/images/talk-light.svg" width="380" align="left" alt="运行 Claude Code 的 Cart 写道：“购物车现在会带上库存，不用再查。”运行 OpenCode 的 Checkout page 回复：“已去掉，少一次请求。”" />
</picture>

**它们互相发消息。** 如果 Agent 正在忙，发给它的消息会等当前这一轮结束后再送达。

<br clear="left" />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/handoff-dark.svg" />
  <img src="docs/images/handoff-light.svg" width="380" align="left" alt="运行 Claude Code 的 Payment 用完额度后变暗。执行 vibest handoff ses_7f3a --harness pi 之后，Pi 接替了它，写道：“消息和改动都在我这里，我来写测试。”" />
</picture>

**一个用完额度，另一个接着做。** 消息都在，工作目录也不变。

<br clear="left" />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/notes-dark.svg" />
  <img src="docs/images/notes-light.svg" width="380" align="left" alt="所有 Agent 都已离开，“加依赖包之前先问我”这条规则还留在项目里。新来的 Agent 写道：“加依赖包之前我会先问你。”" />
</picture>

**下一个 Agent 照样知道。** 你的规则、笔记和 issue 都留在项目里。

<br clear="left" />

- **并行工作。** 在 Git 仓库里，由其他 Agent 启动的 Agent 默认各用一个 worktree。在普通文件夹里，请让它们分开改不同的文件。
- **终端。** Agent 运行在 [herdr-core](https://github.com/herdrdev/herdr-core) 里，关掉窗口也会继续工作。
- **其他机器。** 项目用 Git 时，Agent 还可以在你的其他机器上工作。
- **会话持久化。** 本地服务 `vibestd` 把会话、消息和回复存在 SQLite 里，重启后排队的消息依然还在。

## 状态

Vibest 目前处于公测阶段（public beta）。

- **更新：** `vibest upgrade`。改动内容见[发布说明](https://github.com/vibest-dev/vibest/releases)。
- **修改默认设置：** `vibest config` 输出当前设置；`vibest config set defaultVibestHarness <harness>` 更换 Coding Agent；`vibest config set defaultVibestAgent coordinator` 可关闭“启动哪个 Agent”的询问。
- **卸载：** 见[卸载说明](docs/getting-started.md#uninstall)（英文）。
- **反馈问题：** 提一个 [issue](https://github.com/vibest-dev/vibest/issues)，写清楚你做了什么、发生了什么，并附上 `vibest doctor` 的输出。
- **许可证：** [Apache-2.0](LICENSE)。
