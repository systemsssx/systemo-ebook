> **Project Guide (HTML Blog): [https://systemsssx.github.io/systemo-ebook/](https://systemsssx.github.io/systemo-ebook/)**
>
> **[简体中文](README.md) | [English](README_EN.md) | [Download Dual Editions (v2.2.0)](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0) | [Tunnel Setup Guide](docs/TUNNEL_GUIDE.md) | [Changelog](CHANGELOG.md)**

# systemo ebook

A local Windows e-book workbench—available as both a **Desktop App** and a **Self-Hosted Mobile PWA Server**—for finding novels, unpacking and repacking e-books (`EPUB / TXT / AZW3 / MOBI`) into clean EPUBs, and sending them directly to Apple Books, Kindle, or e-ink readers.

[![platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-3A291B)](https://github.com/systemsssx/systemo-ebook/releases)
[![release](https://img.shields.io/badge/release-v2.2.0-8E6E3E)](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0)
[![editions](https://img.shields.io/badge/editions-Desktop%20%2B%20Mobile%20Server-5C4631)](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0)
[![blog](https://img.shields.io/badge/docs-HTML%20Blog-5C4631)](https://systemsssx.github.io/systemo-ebook/)
[![GitHub stars](https://img.shields.io/github/stars/systemsssx/systemo-ebook?style=social)](https://github.com/systemsssx/systemo-ebook/stargazers)

![systemo ebook](docs/social-preview.png)

---

## Two Editions, One Core Engine

### 1. Desktop Workbench (Windows Electron App)
- **Curated Pro Max (Z-Library All-Format Pipeline)**: Built-in headless `heartleo/zlib` CLI with persistent top-bar login, daily quota display, and local Top 2 quality ranking. Searches `EPUB / TXT` first for instant hits, automatically falls back to `AZW3 / MOBI` when no EPUB exists, and unpacks KF8/MOBI/EPUB locally with zero external dependencies (no Calibre needed) while stripping duplicate leading chapter headings before repacking.
- **Editable Chapters & Local Upscaling**: Review and adjust chapter splits before packaging; compare same-cover sources for higher resolution and upscale offline with a bundled ONNX model.
- **4 Transfer Channels + Local Library + Split Reader**: Local cloud drive folder sync, LAN WiFi, Send to Kindle, and Baidu Netdisk relay; persistent library and built-in `foliate-js` dual-column reader with draggable split tabs.

### 2. Mobile PWA Server (`web-server/`)
- **Minimalist 3-Tab Mobile UI (`Download · Make · Transfer`)**: Zero external npm dependencies, 4 studio palettes with one-tap day/night toggle, floating progress bar, and full-screen iOS Add-to-Home-Screen PWA support.
- **Standalone Mobile Auth**: Sign into Z-Library directly from the settings drawer and authorize Amazon Send to Kindle directly from the **Transfer** tab via either **Host PC Amazon Login Window** (auto-captures cookies upon sign-in) or **Remote Cookie Paste** (works entirely from your phone, no desktop app installation required).
- **PIN Gate & Silent Windows Autostart**: Protected by a user-defined 6-digit PIN (`scrypt` salted hash, rate-limited brute-force lock, 30-day sliding `HttpOnly Secure` cookie), with generic zero-window `daemon_hidden.pyw` and `install-autostart.ps1`.

---

## Screenshots

### Desktop Edition
| Download & Multi-Source Search | TXT Splitting & Cover Preview |
| :---: | :---: |
| ![Download](docs/screenshots/01-download.png) | ![Make](docs/screenshots/02-make.png) |
| **Four Delivery Channels & Queue** | **Draggable Dual-Page Split** |
| ![Transfer](docs/screenshots/03-transfer-4ch.png) | ![Split Folio](docs/screenshots/05-split-folio.png) |

### Mobile PWA Server Edition (iPhone 390px)
| Download (Pro Max + Web Sources) | Make (Chapters & Cover) | Transfer (Share / Kindle Auth / WiFi) |
| :---: | :---: | :---: |
| <img src="docs/screenshots/09-mobile-download.png" width="230" alt="Mobile Download" /> | <img src="docs/screenshots/10-mobile-make.png" width="230" alt="Mobile Make" /> | <img src="docs/screenshots/11-mobile-transfer.png" width="230" alt="Mobile Transfer" /> |

---

## Custom Domain & Remote Access (Spaceship + Cloudflare Tunnel)

The public server build contains **no hardcoded domain, PIN, or credentials**. To access your home PC from your phone anywhere over HTTPS without port forwarding:

1. **Point Spaceship DNS to Cloudflare**: Add your Spaceship domain to a free Cloudflare account, copy the two assigned Cloudflare nameservers, and set them under **Custom nameservers** in Spaceship Domain Manager.
2. **Create a Cloudflare Tunnel**: In Cloudflare **Zero Trust → Networks → Tunnels → Create a tunnel**, map a subdomain (e.g. `epub.example.com`) to `http://127.0.0.1:8766` and copy the Tunnel Token.
3. **Run the Server**: Copy `web-server/.env.example` to `.env`, set your own 6-digit `EASYPUB_WEB_PIN`, `EASYPUB_WEB_HOSTNAME`, and optional `CLOUDFLARED_TOKEN`, then launch `start-server.cmd` (or run `install-autostart.ps1` for silent zero-window startup).

See the full step-by-step guide (including local `cloudflared.yml` setup) in **[docs/TUNNEL_GUIDE.md](docs/TUNNEL_GUIDE.md)**.

---

## Downloads (v2.2.0 Dual Editions)

Both archives on **[GitHub Releases v2.2.0](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0)** are 100% sanitized with zero personal settings, cookies, or proxy subscriptions:

| Edition | Archive | Size (Unpacked) | Requirements | SHA256 |
| :--- | :--- | :--- | :--- | :--- |
| **Desktop Full** | `systemo-ebook-v2.2.0-desktop-win-x64.rar` | `266.7 MiB` (`279,667,807` B / `339` files) | Windows 10/11 x64 — extract & run `EasyPub.exe` | `73AAC5133B620A2844ECA9DF8ABD3B6946815355EC05916571B69472C151910D` |
| **Mobile Server Standalone** | `systemo-ebook-v2.2.0-server-win-x64.rar` | `181.5 MiB` (`190,345,847` B / `286` files) | Windows 10/11 x64 + Node.js 18+ (bundled backend, no Python/Pandoc install needed) — run `start-server.cmd` | `4C39554E7A4703900A901914EB77AB1789DCFB30A578419CFB1546A1E657F861` |

### Running from Source
```powershell
# Desktop Edition (Node.js 18+, Python 3.11+, Electron 27)
pip install -r requirements.txt
npm install
npm start

# Mobile Server Edition (reuses core scripts in parent folder)
cd web-server
copy .env.example .env
node server.js
```

---

## Disclaimer & Credits

This is a non-commercial personal project built strictly for programming study and personal offline reading convenience—no ads, no paid courses, and no monetization. Please respect copyright, use generated files strictly for personal offline reading, and support authors on official platforms.

Built with [Electron](https://www.electronjs.org/), [foliate-js](https://github.com/johnfactotum/foliate-js), [@readium/css](https://github.com/readium/css), [Pandoc](https://pandoc.org/), [OpenCC](https://github.com/BYVoid/OpenCC), [heartleo/zlib](https://github.com/heartleo/zlib), [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), and [PyInstaller](https://pyinstaller.org/). **All rights reserved.**
