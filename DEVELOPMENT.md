# 开发与验证

## 本地验证

`server/app` 是浏览器版服务与前端源码，`server/system` 是服务配置，`server/vendor` 是与旧服务器相同的 Waitress 依赖。`client` 包含桌面端、局域网主机、浏览器扩展及原项目测试。`tests` 包含升级演练、权限检查、HTTPS 传输和浏览器交互测试。以下命令在本目录执行，使用临时测试数据。

```bash
python3 -B tests/test_workflow.py
python3 -B tests/upgrade.py
(cd client && python3 -B -m unittest discover -q && node test_ui.cjs && node test_catalog.cjs)
python3 -B tests/https_roundtrip.py --large
python3 -B tests/browser.py
python3 -B tests/browser.py --client
node tests/site.cjs
python3 -B package.py
```

使用 Python 3.10+ 和 Node.js 22。升级演练在 Linux 临时目录模拟系统服务与检查命令。HTTPS 测试需要 OpenSSL、HAProxy 和本机回环套接字，使用 HAPROXY 环境变量可指定 HAProxy 路径。加 `--large` 会传输 512 MiB 并验证备份，建议保留至少 4 GiB 可用空间。浏览器测试需要 playwright-core 与 Google Chrome，CHROME_PATH 可指定浏览器程序。测试不需要真实账号。

服务端和桌面端均带独立源码，以便分别分发。修改共享逻辑时同步两端的 relay.py 核心、transfers.py、ownership.py、batches.py 和对应 UI。运行打包命令会检查共享文件并在上一级 dist 下生成服务器、客户端和完整源码三个 ZIP。

## 介绍页

双击 `docs/index.html` 即可离线查看。页面没有构建步骤或远程脚本，所有插图和界面示例都在 `docs/assets/`。页面里的 GitHub 链接指向 F1rmW4r3/RelayCTF 的 main 分支。若在自己的仓库维护副本，请同步调整仓库路径。

## 发布

只将项目源文件加入版本库。新增文件请先核对是否包含本地数据，再更新 `release-files.txt`。打包工具只接受清单中的文件并核对共享代码。三种分发包均包含 GPLv3 许可文件，服务器包另附 Waitress 原始许可。
