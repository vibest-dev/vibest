# 手动试用：两个 agent 在没有 Git 的文件夹里工作

在普通的“终端”窗口里做，不要在 Herdr 或 agent 里做。每一步粘贴一行。

1. 打开试用窗口：

       sh /Users/dinq/.vibest/projects/prj_19b91561900165990f3198d1d6/artifacts/folder-projects-trial/start.sh

   应当看到：提示符变成 `trial notes %`，文件夹里只有 plan.md 和 sources.md，没有 .git。

2. 让主 agent 分工：

       vibest --runtime hc --harness pi --provider tcpa --model glm-5.4 --agent coordinator -- '请让两个帮手同时做：一个根据 sources.md 写 summary.md，另一个把 plan.md 里的日期做成表格写进 dates.md。做完告诉我各自改了哪些文件。'

   应当看到：没有任何地方要你先建 Git 仓库；主 agent 开了两个帮手，最后说出谁改了哪个文件。看完按 Ctrl+\ 回到试用窗口。

3. 看结果：

       ls -A; vibest ls | jq -r '.data[] | .title + "  " + .directory'

   应当看到：多了 summary.md 和 dates.md，仍然没有 .git；三个 agent 后面是同一个文件夹。

4. 停掉并删除试用的一切：

       sh /Users/dinq/.vibest/projects/prj_19b91561900165990f3198d1d6/artifacts/folder-projects-trial/stop.sh; exit

   应当看到：`Stopped and removed.`，然后回到平时的提示符。

- 用的是 Pi，模型是 tcpa 的 glm-5.4。家目录没有换，所以 Pi 用你平时的登录和设置；它的对话记录放在试用文件夹里，最后一起删掉。
- 装好的 vibest、它的后台程序和 ~/.vibest，以及开着的 Herdr，都不受影响：试用的程序、数据、后台程序和终端都在 /tmp/vibest-folder-trial。
- 面板里看不到这次试用，因为开着的面板连的是装好的 vibest；面板在这种文件夹里会少哪些东西，由 #1622 和 #1623 决定，要另外试。
- 程序由 GitHub 的 Mac 从 #1625 编译（898af3b0c3e313ae6346cc2380b994f1118b1a99，已含 #1624），下载保留 14 天。
