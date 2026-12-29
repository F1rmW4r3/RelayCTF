<div align="center">
  <a href="https://f1rmw4r3.github.io/RelayCTF/"><img src="docs/assets/cover.svg" width="100%" alt="RelayCTF · 一张题单，串起整场比赛。自托管的 CTF 团队协作工作台。"></a>
  <p>
    <strong><a href="https://f1rmw4r3.github.io/RelayCTF/">浏览项目展示页</a></strong>
    &nbsp; · &nbsp; <strong><a href="https://github.com/F1rmW4r3/RelayCTF/archive/refs/heads/main.zip">下载完整源码</a></strong>
    &nbsp; · &nbsp; <a href="#start">快速开始</a>
    &nbsp; · &nbsp; <a href="#tour">界面预览</a>
    &nbsp; · &nbsp; <a href="server/README.md">服务器部署</a>
    &nbsp; · &nbsp; <a href="client/README.md">桌面端指南</a>
    &nbsp; · &nbsp; <a href="#faq">常见问题</a>
  </p>
</div>

**RelayCTF** 是为 CTF 战队和校队训练设计的协作工作台。比赛中，队员可以在同一张题单上认领题目、共享笔记和附件、记录复核结果。换人接手时，选中需要的资料就能导出交接包。赛后还可以按题或整场导出复盘。

自托管 · 中文界面 · Python 3.10+ · SQLite · 桌面助手可选 · [GPLv3](LICENSE)

<a id="tour"></a>
## 在一页里看清分工和进度

![工作台实拍。左侧为进度与题单，右侧为认领人、复核人、三类附件和共享记录](docs/assets/board.png)

> 图中是用虚构训练数据拍摄的真实界面。新建工作台从空白账号和比赛开始。[在线切换界面预览和部署方式](https://f1rmw4r3.github.io/RelayCTF/#tour)，或下载源码后双击 `docs/index.html` 离线浏览。

<table>
  <tr>
    <td width="50%"><a href="docs/assets/progress.png"><img src="docs/assets/progress.png" alt="查看各分类待认领题数、完成数与分数"></a><br><strong>比赛概览</strong><br>按分类看待认领、完成数和小计，方便队长调整分工。</td>
    <td width="50%"><a href="docs/assets/export.png"><img src="docs/assets/export.png" alt="勾选要交接的题面、记录和原件"></a><br><strong>交接与复盘</strong><br>选择题面、笔记和原件，复制文字或导出 Markdown、ZIP。</td>
  </tr>
</table>

## 先交材料，稍后补题面

进入比赛，在左栏点 **快速交接**。只需题名即可建题，也可以选已有题目，直接发笔记或拖入多个文件。分类和分值可以之后补录。「本题已解出」可在提交材料时一并更新进度。

| 环节 | 在工作台里怎么做 |
| --- | --- |
| 提交 | WP 区放初稿、脱敏的 AI 会话记录和后续修改稿。指定不同的整理人和复核人。 |
| 整理 | 选「待我整理」，完善文档后把交接阶段改为「待复核」。 |
| 复核 | 选「待我复核」，有问题可退回「需修改」。核对后把含两份终稿的压缩包上传到复核区。 |
| 收录 | 由指定复核人选择终版包并确认收录。移走或删除终版包后要重新核对。 |

题目复核、WP 交接和做题进度分别记录。队长可从右上角头像打开 **队长后台**，查看操作日志、回收站、成员、邀请与容量。详见[交接和恢复说明](server/README.md#比赛中快速交接)。

## 从开赛到归档

| 阶段 | 谁来做 | 在工作台里怎么做 |
| --- | --- | --- |
| 01 · 建赛 | 队长 | 创建比赛，用 CSV、JSON 或受支持的题单响应预览导入，生成单次邀请码。 |
| 02 · 分工 | 解题队员 | 点「我来认领」或「加入协作」。同一道题可以有多位认领人。 |
| 03 · 记录 | 协作队员 | 发布笔记，区分「待核实」和「已确认」，将解题过程放入 WP 附件。 |
| 04 · 复核 | 复核队员 | 点「我已复核」或多选已复核的队员，上传检查记录。后续可以撤销并查阅活动记录。 |
| 05 · 交接 | 全队 | 筛选未复核的题目，选择要交接的资料。赛后导出复盘，队长归档比赛。 |

**认领、进度、复核分别记录。** 标记复核不会改变认领人或自动加分。工作台的分数按手动标记「已完成」的题目累加，正式成绩以赛事平台为准。

### 附件分开存，交接时一起带走

| 题目附件 | WP 附件 | 复核附件 |
| --- | --- | --- |
| 题面提供的原始文件 | 初稿、AI 会话、修改稿 | 复核记录与终版压缩包 |
| `problem/` | `wp/` | `review/` |

- 工作台直接上传单文件最大 **512 MiB**，大文件每块最多 2 MiB。每题每个区最多 10 个文件，支持移动和按内容去重。
- 三个区使用相同的团队权限。已有分区保持不变，未分区的旧文件默认在「题目附件」，点「移动」即可归类。
- 交接 ZIP 可选原件总计 **1 GiB**。浏览器扩展从网页直接采集的文件每批合计上限为 16 MiB，更大的文件请手动上传。

<a id="start"></a>
## 快速开始

**已有队长发来网址？** 直接用浏览器打开团队 HTTPS 地址，点「使用邀请码注册」。已注册的成员用原账号登录。普通队员无需在自己电脑上再开一套服务。

### 我想先在一台电脑试用

1. 安装 Python 3.10 或以上版本。[下载源码 ZIP](https://github.com/F1rmW4r3/RelayCTF/archive/refs/heads/main.zip) 并完整解压到可写目录。本机基础功能只需 Python 标准库。
2. Windows 双击 **`client/start.bat`**。Linux 在仓库根目录运行以下命令。

   ```sh
   sh client/start.sh
   ```

3. 保持启动窗口打开，在自动打开的网页填写队长账号和密码。将终端 `Initial admin code (one use)` 后面的字符串填到「初始化码」。
4. 点「创建第一场比赛」→「新建题目」。多人测试时，可在右上角头像菜单生成邀请码，另开隐私窗口注册队员。

### 选对入口

| 需求 | Windows | Linux | 说明 |
| --- | --- | --- | --- |
| 一台电脑试用 | `client/start.bat` | `sh client/start.sh` | 只供本机浏览器访问 |
| 局域网组队 | `client/host.bat` | `sh client/host.sh` | 由一名队长启动，[配置内网 HTTPS](client/README.md#多台电脑组队) |
| 已有团队服务，需桌面助手 | `client/join.bat` | `sh client/join.sh` | 输入团队 HTTPS 地址，[查看接入说明](client/README.md) |
| 异地组队 | 浏览器 | 浏览器 | 队长先按 [部署指南](server/README.md) 准备 Ubuntu 服务器，成员使用同一团队地址 |

> [!IMPORTANT]
> 工作台只记录团队进度。请遵守比赛规则与资料分享范围。只有在赛事允许的情况下才使用题单同步、浏览器扩展或外部模型。公开仓库和介绍页不提供团队登录入口。

<a id="faq"></a>
## 常见问题

<details>
<summary><strong>使用这个项目必须买服务器或配置 AI 吗？</strong></summary>

本机试用和局域网协作都可以使用自己的电脑。基础分工、笔记、复核和导出均可独立运行。可选的桌面 Agent 由每位成员自行配置，使用外部服务前请核对共享内容及费用。

</details>
<details>
<summary><strong>为什么队员启动后看到创建队长账号的页面？</strong></summary>

如果队长已经开好服务，队员应打开队长提供的网址。运行 start.bat 会打开独立的本机工作台。需要使用桌面端时，请用 join.bat 连接已有团队。

</details>
<details>
<summary><strong>怎么备份？原有 v0.11.0 或 v0.12.0 能升级吗？</strong></summary>

本机数据和附件保存在 team.sqlite3 中。停止本机服务后再复制数据文件。已部署的 IP 版可用 `sudo relay-ip backup` 备份。升级先看 [已有工作台升级步骤](server/README.md)，使用 upgrade.sh。请勿将团队数据库、备份、证书、密钥、.relay-local 或含有真实比赛信息的截图提交到公开仓库。

</details>
<details>
<summary><strong>哪些人可以改动资料？</strong></summary>

队长负责比赛管理及成员邀请。队长和队员可以删除题目、附件，个人只能单独删除自己的笔记。回收站仅队长可以恢复，保留原件并占用磁盘。访客只能查看、下载。归档后共享区只读，队长可恢复比赛。

</details>

## 开发与许可

- [开发与验证](DEVELOPMENT.md) · 界面测试、分块传输测试、升级演练及打包方法
- [client/](client/) · 本机工作台、连接程序、浏览器扩展和可选桌面接入
- [server/](server/) · 团队服务、网页前端、安装和升级脚本
- [docs/](docs/) · 可独立打开的静态介绍页和界面截图

RelayCTF 采用 [GNU GPL 第 3 版](LICENSE)（`GPL-3.0-only`）。发布修改版时，请按许可证要求提供对应源码、保留许可声明并标明修改。软件不提供担保。随附的 Waitress 3.0.2 保留其 [ZPL 2.1 许可](server/vendor/Waitress-LICENSE.txt)。

反馈问题时，请附操作系统、版本、启动方式和复现步骤，隐去账号、网络地址及比赛内容。
