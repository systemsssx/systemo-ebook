> **项目介绍页（HTML Blog）：[https://systemsssx.github.io/systemo-ebook/](https://systemsssx.github.io/systemo-ebook/)**
>
> **[简体中文](README.md) | [English](README_EN.md) | [下载双版本安装包 (v2.2.0)](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0) | [手机版内网穿透教程](docs/TUNNEL_GUIDE.md) | [更新日志](CHANGELOG.md)**

# systemo ebook

Windows 本地电子书工具（提供 **桌面工作台版** 与 **手机 PWA 服务器版** 双版本），用于在电脑或手机上找书、拆解重排电子书与 TXT、生成统一版式的 EPUB，并一键送到 Apple 图书、Kindle 或墨水屏设备。

[![platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-3A291B)](https://github.com/systemsssx/systemo-ebook/releases)
[![release](https://img.shields.io/badge/release-v2.2.0-8E6E3E)](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0)
[![editions](https://img.shields.io/badge/editions-Desktop%20%2B%20Mobile%20Server-5C4631)](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0)
[![blog](https://img.shields.io/badge/docs-HTML%20Blog-5C4631)](https://systemsssx.github.io/systemo-ebook/)
[![GitHub stars](https://img.shields.io/github/stars/systemsssx/systemo-ebook?style=social)](https://github.com/systemsssx/systemo-ebook/stargazers)

![systemo ebook](docs/social-preview.png)

**项目定位：** 把多源网文、Z-Library 精校电子书（`EPUB / TXT / AZW3 / MOBI`）和本地 TXT 整理成带精确目录与高清封面的标准 EPUB，再送到手机、Kindle 或平板；所有解析、重排、封面超分与账号会话均在本机完成。

---

## 一本书是怎么处理的

`找书或导入 TXT` → `拆解清洗与识别章节` → `配高清封面并生成 EPUB` → `发往手机 / Kindle / 墨水屏` → `留在书库与桌面阅读`

- **找书或导入**：支持书名（或 `书名@作者`）跨多书源检索网文、轻小说分卷与 Z-Library「精校源 Pro Max」，也支持直接上传或拖入本地 TXT。
- **全格式本地拆解与防重名分章**：精校源 Pro Max 自动优先筛选 `EPUB / TXT`，库内缺失时自动补搜 `AZW3 / MOBI` 并以零依赖纯 Python 解包器本地拆出正文、原版目录与高清封面，自动过滤重复章节标题后送入转换器统一重排。
- **封面选优与打包成书**：跨源比对高分辨率原图并走本地离线超分模型增强清晰度，合成带精确目录与古典排版的标准 EPUB。
- **多通道传书**：桌面端提供云盘目录、局域网 WiFi、Send to Kindle 与百度网盘中转；手机服务器版精简为 **本地分享（iOS 系统分享直入 Apple 图书）/ Kindle 独立授权传书 / WiFi 传输** 三大核心通道。

---

## 双版本形态

### 1. 桌面工作台版（Windows Electron 客户端）
- **精校源 Pro Max（Z-Library 全格式支持）**：顶栏原生登录弹窗持久保留会话；选源时展示账号当日剩余配额，按权威出版社、精校基因、社区双分与体积健康度选出 **Top 2** 版本供二选一。当目标书在 Z-Library 仅有 `AZW3 / MOBI` 时自动补召回并本地拆解重排（无需安装 Calibre）；若全库仅存 `PDF` 则给出直白提示。
- **TXT 分章校验与封面放大**：支持增删改章节并预览，智能归一化去重避免章名重复出现两遍；封面放大走本地离线 ONNX 模型。
- **本地书库、双栏阅读器与拖拽分屏**：基于 `foliate-js`，内置羊皮、素笺和夜读三套配色；宽屏支持顶栏页签拖拽为左右双页分屏。

### 2. 手机服务器版（`web-server/` · 极简三栏 PWA）
- **极简三栏设计（下载 · 制作 · 传输）**：专为 iPhone / 移动端单手操作打磨，零外部 npm 依赖，支持 4 套书房配色与一键日夜切换，可添加到 iPhone 主屏幕全屏运行。
- **独立账号授权**：手机端即可登录 Z-Library，并在「传输」页或设置抽屉直接完成 **Kindle 独立授权**（支持「在电脑弹出官方 Amazon 登录窗自动捕获会话」与「纯手机远程粘贴 Amazon Cookie 验证保存」两种方式，不再强依赖安装桌面版）。
- **安全门禁与零黑框开机后台自启**：内置自定义 6 位 PIN（`scrypt` 加盐哈希 + 连续错误 5 次锁定 5 分钟 + 30 天滑动 `HttpOnly Secure` 会话 Cookie），附带 `daemon_hidden.pyw` 与 `install-autostart.ps1` 支持 Windows 开机静默后台常驻。

---

## 界面实景

### 桌面端工作台
| 下载与多源检索 | 导入 TXT、分章与封面预览 |
| :---: | :---: |
| ![下载页面](docs/screenshots/01-download.png) | ![制作页面](docs/screenshots/02-make.png) |
| **四条传输通道与待发队列** | **本地书库** |
| ![传输页面](docs/screenshots/03-transfer-4ch.png) | ![本地书库](docs/screenshots/04-library.png) |
| **顶栏拖拽左右分屏** | **内置阅读器（羊皮 / 夜读）** |
| ![左右分屏](docs/screenshots/05-split-folio.png) | ![夜读阅读器](docs/screenshots/08-reader-dark.png) |

### 手机服务器版（iPhone 390px PWA）
| 下载（精校源 Pro Max + 网文源） | 制作（TXT 分章与封面微调） | 传输（分享 / Kindle 授权 / WiFi） |
| :---: | :---: | :---: |
| <img src="docs/screenshots/09-mobile-download.png" width="230" alt="手机下载页" /> | <img src="docs/screenshots/10-mobile-make.png" width="230" alt="手机制作页" /> | <img src="docs/screenshots/11-mobile-transfer.png" width="230" alt="手机传输页" /> |

---

## 手机服务器版公网域名配置（Spaceship + Cloudflare Tunnel）

服务器开源包**不含任何预设私人域名与密码**。只需用自己的域名配合 Cloudflare 免费内网穿透，几分钟即可在外面用手机流量 HTTPS 访问家里的电脑：

1. **Spaceship 域名托管到 Cloudflare DNS**：在 [Cloudflare](https://dash.cloudflare.com/) 添加你在 [Spaceship](https://www.spaceship.com/) 购买的主域名（Free 免费版），拿到两条 Nameserver → 回 Spaceship 域名管理切到 **Custom nameservers** 填入保存，等待数分钟生效。
2. **创建 Cloudflare Tunnel 指向本机 `8766` 端口**：进入 Cloudflare **Zero Trust → Networks → Tunnels → Create a tunnel**，添加 Public Hostname（例如 `epub.example.com` → `HTTP` → `127.0.0.1:8766`），复制生成的 Tunnel Token。
3. **启动手机服务器版并接入隧道**：
   - 解压服务器包（或进入 `web-server/`），复制 `.env.example` 为 `.env`，填入你自定义的 6 位 `EASYPUB_WEB_PIN`、`EASYPUB_WEB_HOSTNAME` 以及可选的 `CLOUDFLARED_TOKEN`；
   - 双击 `start-server.cmd` 测试启动，或在安装 Python 3.11+ 后运行 `powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1` 开启 Windows 零黑框开机静默后台运行；
   - 手机 Safari 打开 `https://epub.example.com` → 输入 PIN → 点「添加到主屏幕」即可。

完整图文命令步骤（含本地 `cloudflared.yml` 命令行方案与排错清单）见 **[docs/TUNNEL_GUIDE.md](docs/TUNNEL_GUIDE.md)**。

---

## 获取与运行（v2.2.0 双版本发布）

前往 **[GitHub Releases v2.2.0](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0)** 按需下载（两个包均为零个人数据的纯净包）：

| 版本 | 发行包文件 | 体积（解压后） | 运行要求 | SHA256 |
| :--- | :--- | :--- | :--- | :--- |
| **桌面完整版** | `systemo-ebook-v2.2.0-desktop-win-x64.rar` | `266.7 MiB`（`279,667,807` B / `339` 文件） | Windows 10/11 x64，解压双击 `EasyPub.exe` | `73AAC5133B620A2844ECA9DF8ABD3B6946815355EC05916571B69472C151910D` |
| **手机服务器开箱版** | `systemo-ebook-v2.2.0-server-win-x64.rar` | `181.5 MiB`（`190,345,847` B / `286` 文件） | Windows 10/11 x64 + Node.js 18+（内置后端，免装 Python/Pandoc），双击 `start-server.cmd` | `4C39554E7A4703900A901914EB77AB1789DCFB30A578419CFB1546A1E657F861` |

### 从源码运行
环境需要 Windows 10/11 x64、Node.js 18+、Python 3.11+（桌面版另需 Electron 27）：

```powershell
# 桌面版
pip install -r requirements.txt
npm install
npm start

# 手机服务器版（自动复用上级源码目录的核心引擎）
cd web-server
copy .env.example .env
node server.js
```

- 核心模块：`zlib_manager.js`（精校源 Pro Max 三段式召回与 Top 2 算法）、`kindle_unpack.py`（纯标准库 AZW3/KF8/MOBI 解包器）、`epub_to_txt.py`（统一电子书拆解与防重名分章）、`epub_generator.py`（古典排版 EPUB 生成）、`web-server/`（零依赖 Node.js 手机 PWA 服务端与 Kindle 独立授权驱动）。
- 大体积运行资源（`fonts/`、`models/`、`pandoc-3.10.2/`、`chromedriver.exe`、`tools/mihomo/`、`tools/zlib/`、冻结后端）随 Release 发行包提供，不提交进 Git 仓库。

---

## 数据与隐私边界

- **零个人数据发布**：公开源码与两份发行包均不含个人设置、书库记录、PIN、域名、Cookie、隧道 ID 或私有代理节点。
- **内置代理说明**：代理内核默认关闭并会自动避让系统已有代理；需要访问受限站点时可直接沿用系统代理，或通过环境变量 `EASYPUB_PROXY_SUB_URL` 自行接入。

---

## 免责声明与致谢

- 用爱发电：这是一个纯粹为了“让自己看书更爽”而写出来的个人折腾项目，仅供编程学习与技术研究，完全无任何商业盈利行为（不卖课、不收费、无广告）。
- 技术本质：项目中的网文/轻小说下载与封面搜刮功能，本质上是对公开网络信息的个人离线缓存与自动化重排（相当于用代码替你完成了“打开网页 ➔ 摘录文字 ➔ 加上封面排成EPUB”的机械劳动），旨在解决多设备阅读的排版与传输痛点，并非为了建立盗版分发平台。
- 版权倡导：好故事值得被温柔对待，更值得被付费支持。本工具生成的电子书仅限个人离线自用与护眼设备转码，严禁用于任何形式的二次分发、传播或商业牟利。看书遇到喜欢的作品，请一定去正版平台订阅支持原作者！

项目基于 [Electron](https://www.electronjs.org/)、[foliate-js](https://github.com/johnfactotum/foliate-js)、[@readium/css](https://github.com/readium/css)、[Pandoc](https://pandoc.org/)、[OpenCC](https://github.com/BYVoid/OpenCC)、[heartleo/zlib](https://github.com/heartleo/zlib)、[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) 和 [PyInstaller](https://pyinstaller.org/) 构建。代码仅供学习交流，**All rights reserved**。
