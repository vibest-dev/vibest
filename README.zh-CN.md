[English](README.md) | 简体中文

<p align="center">
  <img src="apps/vibest-web/public/icon-192.png" width="96" alt="Vibest" />
</p>

# Vibest

**管的是项目，不是单个会话。** Vibest 是一个多 Agent Harness，让 Claude Code、Grok Build、Pi、Antigravity 和 OpenCode 在同一个项目里一起工作。

你只需要跟一个 Agent 对话。它可以启动其他 Agent、给它们分配任务，彼此之间也能互相发消息，不管各自用的是哪个 Coding Agent。你的规则、笔记和 issue 都留在项目里，下一个 Agent 照样知道。每个 Agent 都有自己的终端，你可以随时打开其中任何一个直接介入。运行中的任务可以换一个 Coding Agent 接着做，消息都在，工作目录也不变。项目用 Git 时，Agent 还可以在你的其他机器上工作。

关掉窗口，Agent 照常工作。重启 Vibest，会话和待送达的消息都还在。基于 [herdr-core](https://github.com/herdrdev/herdr-core) 构建。

## 快速开始

需要 macOS 或 Linux，且已安装并登录上面任意一个 Coding Agent（Pi 需要 0.84.3 或更新的版本）：

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
```

如果装完后终端找不到 `vibest`，把对应你的 shell 的这一行粘贴进去，然后新开一个终端：

| Shell           | 这一行                                                           |
| --------------- | ---------------------------------------------------------------- |
| zsh             | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc`        |
| Linux 上的 bash | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc`       |
| macOS 上的 bash | `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bash_profile` |
| fish            | `fish_add_path "$HOME/.local/bin"`                               |

也可以用 npm 或 Bun 安装：

```sh
npm i -g @vibest/cli
```

```sh
bun add -g @vibest/cli
```

然后进入你想工作的文件夹，运行：

```sh
vibest
```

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

![Herdr 应用里的 Vibest：左边是项目和其中的对话；中间的 Agent 列出计划和进展；右边是它启动的八个 Agent，各自标着状态、issue 和分支：一个在等你，五个在工作，两个已完成、处于空闲](docs/images/herdr-app.png)

你自己的布局不会变。想换回去，打开侧边栏底部齿轮里的设置，在 **Look** 里点它就行。

## 工作方式

Agent 之间用和你一样的 `vibest` 命令互相指挥：

```sh
vibest run --harness grok --title '修复不稳定的登录测试' -- '找出登录测试时好时坏的原因并修好'
vibest send ses_7f3a -- '只在 Linux 上失败'
vibest result ses_7f3a
vibest handoff ses_7f3a --harness claude   # 同一个会话、同一个文件夹，换一个 Coding Agent
```

- **收件箱。** 如果 Agent 正在忙，发给它的消息会等当前这一轮结束后再送达。
- **并行工作。** 在 Git 仓库里，由其他 Agent 启动的 Agent 默认各用一个 worktree。在普通文件夹里，请让它们分开改不同的文件。
- **终端。** Agent 运行在 herdr-core 里，关掉窗口也会继续工作。
- **会话持久化。** 本地服务 `vibestd` 把会话、消息和回复存在 SQLite 里，重启后排队的消息依然还在。

## 状态

Vibest 目前处于公测阶段（public beta）。

- **更新：** `vibest upgrade`。改动内容见[发布说明](https://github.com/vibest-dev/vibest/releases)。
- **修改默认设置：** `vibest config` 输出当前设置；`vibest config set defaultVibestHarness <harness>` 更换 Coding Agent；`vibest config set defaultVibestAgent coordinator` 可关闭“启动哪个 Agent”的询问。
- **卸载：** 见[卸载说明](docs/getting-started.md#uninstall)（英文）。
- **反馈问题：** 提一个 [issue](https://github.com/vibest-dev/vibest/issues)，写清楚你做了什么、发生了什么，并附上 `vibest doctor` 的输出。
- **许可证：** [Apache-2.0](LICENSE)。
