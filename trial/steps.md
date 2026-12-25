# 手动试用：两个 agent 在没有 Git 的文件夹里工作

在普通的“终端”窗口里做，不要在 Herdr 或 agent 里做。每一步粘贴一行。

1. 开始：

       sh /Users/dinq/.vibest/projects/prj_19b91561900165990f3198d1d6/artifacts/folder-projects-trial/try.sh

   应当看到：主 agent 直接开工，没有任何地方要你先建 Git 仓库；它开两个帮手，最后说出谁改了哪个文件。看完按 Ctrl+\ 回到平时的提示符。

2. 看结果：

       open /tmp/vibest-folder-trial/notes

   应当看到：文件夹里多了 summary.md 和 dates.md。

3. 结束：

       sh /Users/dinq/.vibest/projects/prj_19b91561900165990f3198d1d6/artifacts/folder-projects-trial/stop.sh

   应当看到：最后一行是 `Stopped and removed.`，试用的程序都停了，试用的文件夹也删了。

- 用的是 Pi，模型是 tcpa 的 glm-5.4。家目录没有换，所以 Pi 用你平时的登录和设置；这次的对话记录放在试用文件夹里，第 3 步一起删掉。Pi 每次启动都会更新 ~/.pi 里自己的设置文件，这次也一样。
- 装好的 vibest、它的后台程序和 ~/.vibest，以及开着的 Herdr，都不受影响：试用的程序、数据、后台程序和终端都在 /tmp/vibest-folder-trial。
- 面板里看不到这次试用，因为开着的面板连的是装好的 vibest；面板在这种文件夹里会少哪些东西，由 #1622 和 #1623 决定，要另外试。
