[English](README.md) | 简体中文

# Vibest

**The multi-agent harness.** 把 Claude Code、Grok Build、Pi、Antigravity 和 OpenCode 当成一个系统来用。

不管背后用的是哪个编程工具，任何一个 agent 都能启动别的 agent，给它们派活、发消息，再拿回结果。这样启动的每个 agent 都有自己的终端、收件箱和 Git worktree，所以很多个可以同时干活，各在各的目录里改；你可以打开其中任何一个，直接插手。正在进行的任务可以换一个编程工具继续，消息和 worktree 都带过去；agent 也可以跑在你的其他机器上。

关掉窗口，agent 照常工作。重启 Vibest，会话和还没送达的消息都在。基于 [herdr-core](https://github.com/herdrdev/herdr-core) 构建。

## 快速开始

需要 macOS 或 Linux，并且已经装好、登录了上面任意一个编程工具：

```sh
curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh
```

如果脚本提示把 `~/.local/bin` 加到 PATH，照做，然后开一个新终端。也可以用 npm 或 Bun 安装：

```sh
npm i -g @vibest/cli
```

```sh
bun add -g @vibest/cli
```

然后进入一个 Git 仓库，运行：

```sh
vibest
```

每个问题都直接按回车；如果问你要打开哪个编程工具，选你在用的那个。打开之后，对它说：

```text
用 Vibest 启动两个只读这个仓库的 agent：一个弄清楚代码是怎么组织的，另一个弄清楚怎么构建和测试。两个都汇报之后，给我一份简短的总结。
```

agent 运行 shell 命令前不会先问你，也没有沙箱：请选一个你放心让 agent 独自干活的仓库。[入门指南](docs/getting-started.md)（英文）会告诉你接下来会看到什么、可以做什么。

### 或者让你的编程工具来装

```text
阅读 https://raw.githubusercontent.com/vibest-dev/vibest/main/docs/install-with-an-agent.md ，按里面的步骤在这台机器上安装 Vibest，然后告诉我怎么开始用。
```

## 工作方式

agent 之间互相指挥，用的就是你也在用的 `vibest` 命令：

```sh
vibest run --harness grok --title '修复不稳定的登录测试' -- '找出登录测试时好时坏的原因并修好'
vibest send ses_7f3a -- '只在 Linux 上失败'
vibest result ses_7f3a
vibest handoff ses_7f3a --harness claude   # 同一个会话、同一个 worktree，换一个编程工具
```

- **收件箱。** 发给正在忙的 agent 的消息，会等它这一轮结束再送达。
- **各用各的目录。** 由别的 agent 启动的 agent 都有自己的 worktree，并行时不会在同一个目录里改代码。
- **终端。** agent 运行在 herdr-core 里，关掉窗口也会继续工作。
- **会话会保留。** 本地服务 `vibestd` 把会话、消息和回复存在 SQLite 里，重启之后，排队的消息还在。

## 状态

Vibest 目前是公开测试版（public beta）。

- **更新：** `vibest upgrade`。每个版本改了什么，见[发布说明](https://github.com/vibest-dev/vibest/releases)。
- **修改默认设置：** `vibest config` 列出当前设置；`vibest config set defaultVibestHarness <harness>` 更换编程工具；`vibest config set defaultVibestAgent coordinator` 之后不再询问启动哪个 agent。
- **卸载：** 见 [Uninstall](docs/getting-started.md#uninstall)（英文）。
- **反馈问题：** 提一个 [issue](https://github.com/vibest-dev/vibest/issues)，写清楚你做了什么、发生了什么，并附上 `vibest doctor` 的输出。
- **许可证：** [Apache-2.0](LICENSE)。
