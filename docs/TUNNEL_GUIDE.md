# 手机服务器版域名与内网穿透配置（Spaceship + Cloudflare Tunnel）

家里电脑一般没有固定公网 IP，要在外面用手机流量访问本机的 EasyPub 手机版，比较省心的做法是买一个便宜域名托管到 Cloudflare，再用免费的 Cloudflare Tunnel 把本机 `8766` 端口挂出去。这样不用配路由器端口映射，也会自动带 HTTPS 证书。

公开包里不带任何预设域名和密码，按下面三步换成你自己的就行。

---

## 准备材料

1. 运行手机服务器版的 Windows 电脑（已装 Node.js 18+，先跑通本地 `http://127.0.0.1:8766/health`）。
2. 一个域名：在 [Spaceship](https://www.spaceship.com/) 买一个便宜后缀就行（比如 `.xyz` 或 `.top`，首年一两美元）。
3. 一个免费的 [Cloudflare](https://dash.cloudflare.com/) 账号。

---

## 一、把 Spaceship 域名交给 Cloudflare 解析

1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，点右上角 **添加域（Add a domain）**，输入刚买的主域名（比如 `example.com`），套餐选 **Free**。
2. Cloudflare 会给出两条 Nameserver 地址，格式类似：
   ```text
   alice.ns.cloudflare.com
   bob.ns.cloudflare.com
   ```
3. 登录 [Spaceship](https://www.spaceship.com/) → **Domain Manager** → 点进你的域名 → 找到 **Nameservers**，切到 **Custom nameservers**。
4. 把 Cloudflare 给的两条地址填进去保存。
5. 等 5 到 10 分钟，回 Cloudflare 刷新页面，域名状态变成 **Active** 就托管好了。

---

## 二、建一条 Cloudflare Tunnel 指向本机 8766 端口

下面两种做法任选一种，新手直接用方式 A 省事很多。

### 方式 A：在 Cloudflare 网页里点几下（不用写配置文件）

1. 在 Cloudflare 左侧进 **Zero Trust** → **Networks** → **Tunnels** → 点 **Create a tunnel**。
2. 类型选 **Cloudflared**，随便起个名字（比如 `easypub-home`）保存。
3. 在安装指引页选 **Windows (64-bit)**：
   - 下载安装 `cloudflared`（或者在终端执行 `winget install Cloudflare.cloudflared`）；
   - 复制页面给出的那串 **Token**（`--token ` 后面的长字符串）。
4. 下一步进入 **Public Hostname**，填好转发规则并保存：
   - **Subdomain**：填你想要的子域名前缀，比如 `epub`
   - **Domain**：选刚才托管的主域名（组合起来就是 `https://epub.example.com`）
   - **Service Type**：选 `HTTP`
   - **URL**：填 `127.0.0.1:8766`
5. 让隧道在电脑上跑起来（二选一）：
   - **作为 Windows 系统服务运行**：以管理员身份打开终端，直接粘贴运行 Cloudflare 页面给出的 `cloudflared.exe service install <你的Token>`。
   - **跟着 EasyPub 守护脚本一起后台跑**：把 `web-server/.env.example` 复制一份改名为 `.env`，填上你的 PIN、域名和 Token：
     ```env
     EASYPUB_WEB_PIN=你的6位数字PIN
     EASYPUB_WEB_HOSTNAME=epub.example.com
     CLOUDFLARED_TOKEN=粘贴你的Token
     ```
     后面运行 `install-autostart.ps1` 时，隧道会和 EasyPub 服务一起在后台静默启动。

### 方式 B：命令行配合 `cloudflared.yml`（适合同一条隧道挂好几个服务）

1. 安装 `cloudflared` 后，在终端登录授权：
   ```powershell
   cloudflared tunnel login
   ```
2. 创建隧道并绑定子域名：
   ```powershell
   cloudflared tunnel create easypub-home
   cloudflared tunnel route dns easypub-home epub.example.com
   ```
3. 把 `web-server/cloudflared.example.yml` 复制为 `cloudflared.yml`，替换成你自己的隧道 UUID、凭据文件路径和子域名：
   ```yaml
   tunnel: 你的隧道UUID
   credentials-file: C:\Users\你的用户名\.cloudflared\你的隧道UUID.json

   ingress:
     - hostname: epub.example.com
       service: http://127.0.0.1:8766
     - service: http_status:404
   ```
4. 先在终端测试能跑通：
   ```powershell
   cloudflared tunnel --config .\cloudflared.yml run easypub-home
   ```
   如果要放后台开机自启，把配置文件路径和隧道名填进 `.env` 的 `CLOUDFLARED_CONFIG` 与 `CLOUDFLARED_TUNNEL_NAME` 就行。

---

## 三、启动服务、手机访问与开机后台运行

1. **首次启动并设置 PIN**：
   - 双击 `web-server/start-server.cmd`，按提示输入你自己想用的 6 位数字 PIN（直接回车会随机生成一个打印在窗口里）。
   - 本机浏览器打开 `http://127.0.0.1:8766/health`，看到 `{"ok":true,"service":"easypub_web"}` 说明服务已经起来了。
2. **手机打开并加到主屏幕**：
   - 在 iPhone Safari 打开 `https://epub.example.com`，输入你的 6 位 PIN（默认记住 30 天）。
   - 点底部分享按钮，选「添加到主屏幕」，之后点桌面的图标就能全屏打开。
3. **在手机上登录账号**：
   - Z-Library 账号点右上角齿轮（或顶栏状态胶囊）登录；
   - Kindle 传书切到「传输」页点「去授权」，弹窗里会直接显示 Amazon 登录页，在手机上点页面、用下方输入栏填账号密码和验证码，登完后会自动保存会话；如果电脑上没装 Chrome 或 Edge，也可以展开底部改用粘贴 Cookie。
4. **开机后台静默运行（可选）**：
   - 电脑装有 Python 3.11+（带 `pythonw.exe`）时，在 `web-server/` 目录执行：
     ```powershell
     powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1
     ```
   - 之后开机时服务会在后台运行，不会弹命令行黑框。不想自启了执行 `powershell -ExecutionPolicy Bypass -File .\install-autostart.ps1 -Uninstall` 就能删掉。

---

## 常见问题

- **本机能打开 `127.0.0.1:8766/health`，但域名打不开**：先确认 `cloudflared` 正在运行、Cloudflare 上域名状态已经是 `Active`，再检查 Public Hostname 里 Service Type 选的是 `HTTP` 而不是 `HTTPS`。
- **忘记或想改 PIN**：在 `web-server/` 目录执行 `node server.js --init-pin=新的6位数字`，原来的书不会丢。
- **只想在家里局域网用，不想买域名**：把 `.env` 里的 `EASYPUB_WEB_HOST` 改成 `0.0.0.0`，手机连同一个 WiFi 访问 `http://电脑局域网IP:8766` 也能用，只是非 HTTPS 下 iOS 的系统原生分享面板会退回成普通下载。
