> **项目介绍页（HTML Blog）：[https://systemsssx.github.io/systemo-ebook/](https://systemsssx.github.io/systemo-ebook/)**
>
> **[简体中文](README.md) | [English](README_EN.md) | [下载安装包](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0) | [手机版域名配置](docs/TUNNEL_GUIDE.md) | [更新日志](CHANGELOG.md)**

# systemo ebook

Windows 本地电子书工具，用来找书、整理 TXT 和常见电子书格式、生成统一的 EPUB，再传到手机、Kindle 或平板上看。现在同时提供桌面端和手机网页服务端两个版本。

[![platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-3A291B)](https://github.com/systemsssx/systemo-ebook/releases)
[![release](https://img.shields.io/badge/release-v2.2.0-8E6E3E)](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0)
[![blog](https://img.shields.io/badge/docs-HTML%20Blog-5C4631)](https://systemsssx.github.io/systemo-ebook/)
[![GitHub stars](https://img.shields.io/github/stars/systemsssx/systemo-ebook?style=social)](https://github.com/systemsssx/systemo-ebook/stargazers)

![systemo ebook](docs/social-preview.png)

**项目定位：** 把网文、Z-Library 上的电子书和本地 TXT 整理成带目录与封面的标准 EPUB，再送到自己常用的阅读设备。文本处理、封面放大和账号会话都留在本机，平时少来回切软件。

---

## 一本书是怎么处理的

`找书或导入 TXT` → `识别章节与配封面` → `生成 EPUB` → `发往阅读设备` → `留在书库与桌面阅读`

- **找书或导入**：输入书名（或 `书名@作者`）从多个书源检索正文与轻小说分卷，也可以直接拖入本地 TXT。
- **拆解与分章**：除了常见网文源，也可以通过内置的 Z-Library 源找出版精校本。支持 EPUB、TXT、AZW3 和 MOBI，下回来的电子书会在本地拆成纯文本、提取原书目录和封面，再按统一版式重新打包。
- **配封面与成书**：联网查作者与候选封面，比对同图后选分辨率更高的原图，再由本地模型放大清晰度，最后合成标准 EPUB。
- **传往设备**：桌面端提供本地云盘目录、局域网 WiFi、Send to Kindle 和百度网盘中转四条通道。手机网页版只保留本地分享、Send to Kindle 和局域网 WiFi 三种方式。
- **入库与阅读**：桌面端生成的书会留在本地书库里，更换导出目录也不会丢记录，双击可以直接用内置阅读器打开。

---

## 两个版本怎么选

### 桌面版（Windows 客户端）
适合平时主要在电脑前找书、微调目录、管理书库或在电脑上直接阅读的人。内置双栏阅读器（羊皮、素笺、夜读三套配色），宽屏下可以把顶栏页签拖成左右双页分屏。

Z-Library 源接入在顶栏登录，会话留在本机。选书时先找 EPUB 和 TXT，找不到或者数量不够 2 本时，会自动补找 AZW3 和 MOBI 并一起打分，列出排名前 2 的版本供选择。如果一本书在库里只有 PDF，会直接说明，不强转文字。

### 手机网页服务端（`web-server/`）
适合想直接拿手机操作家里电脑找书、转格式并立刻传到 Apple 图书或 Kindle 的人。界面按手机习惯收成「下载、制作、传输」三栏，可以在 iPhone Safari 里添加到主屏幕全屏打开。

- **登录门禁**：自己设一个 6 位数字 PIN，连续输错 5 次锁定 5 分钟，登录态默认保持 30 天。
- **Kindle 授权**：不用先装桌面版。在手机「传输」页点授权，弹窗里会直接显示 Amazon 登录页，在手机上点页面、用下方输入栏填账号密码和验证码，登完后自动保存会话；如果宿主机没装 Chrome 或 Edge，也可以展开底部改用粘贴 Cookie。
- **公网访问与后台运行**：公开发行包里不带任何预设域名或密码。需要出门用流量连回家里电脑时，按 [手机版域名配置](docs/TUNNEL_GUIDE.md) 用 Spaceship 域名配 Cloudflare Tunnel 穿透就行，另外附带了 Windows 后台开机自启脚本。

---

## 界面实景

### 桌面端
| 下载与多源检索 | 导入 TXT、分章与封面预览 |
| :---: | :---: |
| ![下载页面](docs/screenshots/01-download.png) | ![制作页面](docs/screenshots/02-make.png) |
| **四条传输通道与待发队列** | **本地书库** |
| ![传输页面](docs/screenshots/03-transfer-4ch.png) | ![本地书库](docs/screenshots/04-library.png) |
| **顶栏拖拽左右分屏** | **内置阅读器（夜读配色）** |
| ![左右分屏](docs/screenshots/05-split-folio.png) | ![夜读阅读器](docs/screenshots/08-reader-dark.png) |

### 手机网页版（iPhone 390px）
| 下载 | 制作 | 传输 |
| :---: | :---: | :---: |
| <img src="docs/screenshots/09-mobile-download.png" width="230" alt="手机下载页" /> | <img src="docs/screenshots/10-mobile-make.png" width="230" alt="手机制作页" /> | <img src="docs/screenshots/11-mobile-transfer.png" width="230" alt="手机传输页" /> |

---

## 数据与使用边界

- **本地处理**：文本清洗、电子书解包、分章、封面放大和书库管理都在本机完成。公开源码和两份安装包里都不含个人设置、域名、PIN、书库记录、Cookie 或私有代理节点。
- **账号与网络**：Z-Library、Kindle、百度网盘都需要登录你自己的账号，会话只存在你自己的电脑目录里。WiFi 传输需要手机和电脑连在同一局域网。
- **代理说明**：内置代理默认关闭，会自动避让系统已有代理。需要访问受限站点时，可以沿用系统代理，或通过环境变量 `EASYPUB_PROXY_SUB_URL` 自行配置订阅。

---

## 获取与运行

### 直接下载安装包（Windows 10 / 11 x64 · v2.2.0）
前往 [Releases](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0) 按需要下载，解压到可写目录（如 `D:\systemo-ebook`，不要放在 `C:\Program Files`）：

| 版本 | 文件名 | 大小 | 启动方式 | SHA256 |
| :--- | :--- | :--- | :--- | :--- |
| 桌面完整版 | `systemo-ebook-v2.2.0-desktop-win-x64.rar` | `266.7 MiB`（解压 `339` 文件 / `922.5 MB`） | 双击 `EasyPub.exe` | `73AAC5133B620A2844ECA9DF8ABD3B6946815355EC05916571B69472C151910D` |
| 手机服务器版 | `systemo-ebook-v2.2.0-server-win-x64.rar` | `183.2 MiB`（解压 `276` 文件 / `666.6 MB`） | 装好 Node.js 18+ 后双击 `start-server.cmd`（已内置后端与 Pandoc，不用另装 Python） | `3EF6E3A50AB397746E7146CB9F1EEF1CC9E4BFD284FF90D0073D53847E135B59` |

手机服务器版绑定自己域名（Spaceship + Cloudflare Tunnel）和开机后台运行的方法见 [docs/TUNNEL_GUIDE.md](docs/TUNNEL_GUIDE.md)。

### 从源码运行
需要 Windows 10 / 11 x64、Node.js 18+、Python 3.11+（桌面端另需 Electron 27）：

```powershell
# 桌面端
pip install -r requirements.txt
npm install
npm start

# 手机服务端（自动调用上级目录的脚本）
cd web-server
copy .env.example .env
node server.js
```

大体积运行资源（`fonts/`、`models/`、`pandoc-3.10.2/`、`chromedriver.exe`、`tools/mihomo/`、`tools/zlib/` 和打包后端）随 Release 压缩包提供，不放在 Git 仓库里。历史变更见 [CHANGELOG.md](CHANGELOG.md)。

---

## 免责声明与致谢

- 用爱发电：这是一个纯粹为了“让自己看书更爽”而写出来的个人折腾项目，仅供编程学习与技术研究，完全无任何商业盈利行为（不卖课、不收费、无广告）。
- 技术本质：项目中的网文/轻小说下载与封面搜刮功能，本质上是对公开网络信息的个人离线缓存与自动化重排（相当于用代码替你完成了“打开网页 ➔ 摘录文字 ➔ 加上封面排成EPUB”的机械劳动），旨在解决多设备阅读的排版与传输痛点，并非为了建立盗版分发平台。
- 版权倡导：好故事值得被温柔对待，更值得被付费支持。本工具生成的电子书仅限个人离线自用与护眼设备转码，严禁用于任何形式的二次分发、传播或商业牟利。看书遇到喜欢的作品，请一定去正版平台订阅支持原作者！

项目基于 [Electron](https://www.electronjs.org/)、[foliate-js](https://github.com/johnfactotum/foliate-js)、[@readium/css](https://github.com/readium/css)、[Pandoc](https://pandoc.org/)、[OpenCC](https://github.com/BYVoid/OpenCC)、[heartleo/zlib](https://github.com/heartleo/zlib)、[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) 和 [PyInstaller](https://pyinstaller.org/) 构建。代码仅供学习交流，**All rights reserved**。
