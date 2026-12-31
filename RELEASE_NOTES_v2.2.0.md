# systemo ebook v2.2.0（双版本发布：桌面完整版 + 手机服务器开箱版）

> 发布日期：2026-12-31
> 专题介绍页（HTML Blog）：[https://systemsssx.github.io/systemo-ebook/](https://systemsssx.github.io/systemo-ebook/)
> 手机版公网域名配置教程（Spaceship + Cloudflare 内网穿透）：[docs/TUNNEL_GUIDE.md](https://github.com/systemsssx/systemo-ebook/blob/main/docs/TUNNEL_GUIDE.md)

## 本版核心更新

### 1. 新增「手机 PWA 服务器版」（独立开箱包 + 开源 `web-server/`）
- **极简三栏 PWA（下载 · 制作 · 传输）**：专为手机单手操作打磨，支持 iPhone 添加主屏幕全屏运行、4 套书房配色与一键日夜切换；
- **独立 Kindle 传书授权**：传输页与设置抽屉直接内置「去授权」入口，支持 **在电脑弹出 Amazon 官方登录窗自动捕获保存** 或 **纯手机远程粘贴 Amazon Cookie 在线验签**，无需再预先安装桌面版；
- **自定义安全门禁与零黑框开机自启**：首次启动自定义 6 位数字 PIN（零预设私人域名/密码），附带 `.env.example`、`cloudflared.example.yml`、`start-server.cmd`、`daemon_hidden.pyw`、`install-autostart.ps1` 与完整的 **Spaceship + Cloudflare Tunnel** 教程。

### 2. 精校源 Pro Max 全格式升级（通吃 `EPUB / TXT / AZW3 / MOBI`）
- **三段式智能补召回**：先秒查 `EPUB + TXT`（不拖慢已有 EPUB 的书）；当 Z-Library 仅有 `AZW3 / MOBI` 版时自动补搜并统一按质量打分选出 Top 2；若全库仅存 `PDF` 则给出直白原因提示；
- **纯 Python 标准库零依赖 Kindle 解包器（`kindle_unpack.py`）**：免装 Calibre，完整支持 `AZW3 (KF8)`、`MOBI6/7`、双格式 `Combo MOBI+KF8`、PalmDOC LZ77 / HuffCDIC 解压、DRM 加密显式拦截、NCX / `filepos` 精准目录分章与高清原封提取。

### 3. 修复拆解重排章节名重复两遍的问题
- 在 `epub_to_txt.py` 与 `epub_generator.py` 同步加入章节首行归一化去重，覆盖中阿数字差异（`第1章` ↔ `第一章`）、两行拆分标题（`第一章` + `副标题`）、BOM/空格差异及连续重复标题。

---

## 双版本安装包校验（均通过零个人数据净身审计）

### 桌面完整版（Windows 10/11 x64）
- 文件：`systemo-ebook-v2.2.0-desktop-win-x64.rar`
- 体积：`279,667,807` 字节（`266.7 MiB`），解压后 `339` 文件 / `922.5 MB`
- SHA256：`73AAC5133B620A2844ECA9DF8ABD3B6946815355EC05916571B69472C151910D`

### 手机服务器开箱版（Windows 10/11 x64 + Node.js 18+）
- 文件：`systemo-ebook-v2.2.0-server-win-x64.rar`
- 体积：`190,345,847` 字节（`181.5 MiB`），解压后 `286` 文件 / `666.3 MB`（内置冻结后端、`pandoc`、`zlib.exe` 与超分模型，免装 Python）
- SHA256：`4C39554E7A4703900A901914EB77AB1789DCFB30A578419CFB1546A1E657F861`
