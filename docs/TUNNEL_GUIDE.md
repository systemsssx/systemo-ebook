# 手机服务器版公网访问指南：Spaceship 域名 + Cloudflare Tunnel 内网穿透

通过 **Spaceship（买域名） + Cloudflare Tunnel（免费内网穿透 + 自动 HTTPS）**，不需要公网 IP、不需要路由器端口映射、也不用买云服务器，只需几分钟就能让 iPhone / Android 随时随地通过自己的二级域名（例如 `https://epub.example.com`）直连家里电脑上的 EasyPub 手机服务器版，并在 Safari 里点「添加到主屏幕」作为原生感 PWA 使用。

> **隐私与安全说明**：所有数据、书库、Z-Library 与 Kindle 会话全部留在你自己的电脑里；外网入口由你自定义的 6 位 PIN（`scrypt` 加盐哈希 + 连续输错 5 次锁定 5 分钟 + `HttpOnly Secure` 会话 Cookie）保护。

---

## 准备工作

1. 一台安装好 **Node.js 18+** 的 Windows 电脑（已解压 `systemo-ebook-v2.2.0-server-win-x64.rar`，或从源码仓进入 `web-server/` 目录）。
2. 一个 **Spaceship** 账号（[spaceship.com](https://www.spaceship.com/)）与任意一个便宜域名（如 `.xyz` / `.top` / `.com`，首年通常 1–2 美元）。
3. 一个免费的 **Cloudflare** 账号（[dash.cloudflare.com](https://dash.cloudflare.com/)）。

---

## 第一步：把 Spaceship 域名的 DNS 托管到 Cloudflare

1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，点击右上角 **添加域（Add a domain）**，输入你在 Spaceship 购买的主域名（例如 `example.com`），计划选择 **Free（免费版）**。
2. Cloudflare 会分配给你两条专属的 **Nameserver（域名服务器）**，类似：
   ```text
   alice.ns.cloudflare.com
   bob.ns.cloudflare.com
   ```
3. 登录 [Spaceship 控制台](https://www.spaceship.com/) → **Domain Manager（域名管理）** → 点开你的域名 → 找到 **Nameservers（域名服务器）** → 选择 **Custom nameservers（自定义 DNS）**。
4. 填入刚才从 Cloudflare 复制的两条 Nameserver 并保存。
5. 等待 2–10 分钟，回 Cloudflare 刷新，域名状态变为 **Active（有效）** 即托管成功。

---

## 第二步：配置 Cloudflare Tunnel 内网穿透（两种方式任选其一）

### 方式 A：Cloudflare Zero Trust 网页面板（推荐，免写配置文件）

1. 在 Cloudflare 控制台左侧菜单进入 **Zero Trust** → **Networks（网络）** → **Tunnels（隧道）** → 点击 **Create a tunnel（创建隧道）**。
2. 连接器选择 **Cloudflared**，给隧道起个名字（例如 `easypub-home`）并保存。
3. 在安装指引页选择 **Windows (64-bit)**：
   - 下载并安装 `cloudflared`（或在命令行执行 `winget install Cloudflare.cloudflared`）；
   - 复制页面给出的那串很长的 **Token**（`--token eyJhIjoi...` 后面的部分）。
4. 点下一步进入 **Public Hostname（公共主机名）** 配置：
   - **Subdomain（子域名）**：填你想用的前缀，例如 `epub`
   - **Domain（域名）**：下拉选你的主域名（如 `example.com`）→ 组合为 `https://epub.example.com`
   - **Service Type**：选 `HTTP`
   - **URL**：填 `127.0.0.1:8766`
   - 点击 **Save tunnel（保存隧道）**，Cloudflare 会自动在 DNS 里生成对应的 CNAME 记录并签发 HTTPS 证书。
5. **一键运行隧道**：
   - **方法 1（推荐，随 Windows 系统服务后台运行）**：用管理员权限打开终端，直接运行 Cloudflare 页面提供的 `cloudflared.exe service install <你的Token>`。
   - **方法 2（随 EasyPub 静默守护脚本一起运行）**：把 `web-server/.env.example` 复制为 `.env`，填入：
     ```env
     EASYPUB_WEB_PIN=你的6位数字PIN
     EASYPUB_WEB_HOSTNAME=epub.example.com
     CLOUDFLARED_TOKEN=粘贴你的Token
     ```
     运行 `install-autostart.ps1`，开机即可零黑框同时拉起 EasyPub 服务与内网穿透隧道。

---

### 方式 B：本地命令行 + `cloudflared.yml`（适合同条隧道挂多个自托管服务）

1. 安装 `cloudflared`（`winget install Cloudflare.cloudflared`），在终端登录 Cloudflare 授权域名：
   ```powershell
   cloudflared tunnel login
   ```
2. 创建隧道并绑定子域名 DNS：
   ```powershell
   cloudflared tunnel create easypub-home
   cloudflared tunnel route dns easypub-home epub.example.com
   ```
3. 复制 `web-server/cloudflared.example.yml` 为 `cloudflared.yml`，把 `tunnel` UUID、`credentials-file` 路径与 `hostname` 改成你自己的值：
   ```yaml
   tunnel: 你的隧道UUID
   credentials-file: C:\Users\你的用户名\.cloudflared\你的隧道UUID.json

   ingress:
     - hostname: epub.example.com
       service: http://127.0.0.1:8766
     - service: http_status:404
   ```
4. 测试运行：
   ```powershell
   cloudflared tunnel --config .\cloudflared.yml run easypub-home
   ```
   若想随开机无黑框后台运行，在 `.env` 中配置 `CLOUDFLARED_CONFIG` 与 `CLOUDFLARED_TUNNEL_NAME` 后运行 `install-autostart.ps1` 即可。

---

## 第三步：启动手机服务器版并添加到 iPhone 主屏幕

1. **首次启动与设 PIN**：
   - 双击 `web-server/start-server.cmd`（按提示输入你自己的 6 位数字 PIN），或直接复制 `.env.example` 为 `.env` 填好 `EASYPUB_WEB_PIN` 后运行 `node server.js`。
   - 浏览器打开 `http://127.0.0.1:8766/health` 返回 `{"ok":true,"service":"easypub_web"}` 即启动成功。
2. **手机访问与安装 PWA**：
   - 在 iPhone Safari 打开 `https://epub.example.com`，输入你的 6 位 PIN（自动记住 30 天）。
   - 点底部分享按钮 → **「添加到主屏幕」**，桌面即生成独立全屏 EasyPub 图标。
3. **在手机上配置账号**：
   - **Z-Library（精校源 Pro Max）**：点顶栏右上角设置齿轮（或状态胶囊），登录自己的 Z-Library 账号；
   - **Kindle 传书授权**：切到「传输」页点 Kindle 行的 **「去授权」**，可选 **在电脑弹出官方 Amazon 登录窗**（登录后自动捕获会话）或 **纯手机粘贴 Amazon Cookie** 完成独立授权。
4. **开机零黑框后台常驻（可选）**：
   - 确认已安装 Python 3.11+（含 `pythonw.exe`），在 `web-server/` 目录执行：
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
     ```
   - 如需取消自启，执行 `powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1 -Uninstall`。

---

## 常见问题排查

- **外网打不开但 `http://127.0.0.1:8766/health` 正常**：检查 `cloudflared` 是否在运行、Cloudflare 域名状态是否为 `Active`、以及 Public Hostname 指向的是 `http://127.0.0.1:8766`（注意协议是 `http` 不是 `https`）。
- **修改访问 PIN**：在 `web-server/` 目录执行 `node server.js --init-pin=新的6位数字` 即可即时覆盖哈希并保留书库。
- **仅在家里局域网用、不想买域名**：把 `.env` 里 `EASYPUB_WEB_HOST` 改为 `0.0.0.0`，手机连同一 WiFi 直接访问 `http://电脑局域网IP:8766` 即可（仅 HTTP 下 iOS 系统分享部分受限，公网 HTTPS 体验最完整）。
