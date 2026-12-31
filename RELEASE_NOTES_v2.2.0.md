# systemo ebook v2.2.0

> 发布日期：2026-12-31
> 项目介绍页：[https://systemsssx.github.io/systemo-ebook/](https://systemsssx.github.io/systemo-ebook/)
> 手机版域名与内网穿透配置：[docs/TUNNEL_GUIDE.md](https://github.com/systemsssx/systemo-ebook/blob/main/docs/TUNNEL_GUIDE.md)

## 更新内容

- **新增手机网页服务端版本**：除了原来的 Windows 桌面版，现在多了一个跑在本机的手机网页版（下载、制作、传输三栏），可以在 iPhone Safari 里加到主屏幕用。公开包不含任何个人域名和密码，配合 Spaceship 域名与 Cloudflare Tunnel 就能在外面用流量访问，并附带 Windows 后台开机自启脚本。
- **手机端补齐独立 Kindle 授权**：在传输页和设置里可以直接授权 Amazon Send to Kindle，弹窗内直接显示可交互的 Amazon 登录页，在手机上点页面、填账号密码和验证码就能完成登录并自动保存会话（底部也保留粘贴 Cookie 备用），不用去电脑前操作，也不用先装桌面版。
- **Z-Library 源支持 AZW3 和 MOBI 本地解包**：搜书时先找 EPUB 和 TXT，找不到或不够 2 本时会自动补找 AZW3 和 MOBI，在本地直接拆解正文、目录和封面（不用装 Calibre），遇到 DRM 加密或全库只有 PDF 时会给出明确提示。
- **修复章节名重复**：修正拆解电子书转回 EPUB 时，因目录与正文标题格式不一致（数字写法、标点空格、两行拆分或 BOM）导致章节名在开头出现两遍的问题。

## 压缩包校验（不含个人数据）

**桌面完整版（Windows 10/11 x64）**
- 文件：`systemo-ebook-v2.2.0-desktop-win-x64.rar`
- 体积：`279,667,807` 字节（`266.7 MiB`），解压后 `339` 文件 / `922.5 MB`
- SHA256：`73AAC5133B620A2844ECA9DF8ABD3B6946815355EC05916571B69472C151910D`

**手机服务器版（Windows 10/11 x64 + Node.js 18+）**
- 文件：`systemo-ebook-v2.2.0-server-win-x64.rar`
- 体积：`192,111,780` 字节（`183.2 MiB`），解压后 `276` 文件 / `666.6 MB`（已内置后端与 Pandoc，不用另装 Python）
- SHA256：`3EF6E3A50AB397746E7146CB9F1EEF1CC9E4BFD284FF90D0073D53847E135B59`
