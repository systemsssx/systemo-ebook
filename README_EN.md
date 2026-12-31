> **Project Guide (HTML Blog): [https://systemsssx.github.io/systemo-ebook/](https://systemsssx.github.io/systemo-ebook/)**
>
> **[简体中文](README.md) | [English](README_EN.md) | [Download Release](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0) | [Tunnel Guide](docs/TUNNEL_GUIDE.md) | [Changelog](CHANGELOG.md)**

# systemo ebook

A local Windows e-book tool for finding novels, unpacking and formatting TXT/EPUB/AZW3/MOBI files into consistent EPUBs, and sending them to phones, Kindles, or tablets. Available as both a Windows desktop app and a self-hosted mobile web server.

[![platform](https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-3A291B)](https://github.com/systemsssx/systemo-ebook/releases)
[![release](https://img.shields.io/badge/release-v2.2.0-8E6E3E)](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0)
[![blog](https://img.shields.io/badge/docs-HTML%20Blog-5C4631)](https://systemsssx.github.io/systemo-ebook/)
[![GitHub stars](https://img.shields.io/github/stars/systemsssx/systemo-ebook?style=social)](https://github.com/systemsssx/systemo-ebook/stargazers)

![systemo ebook](docs/social-preview.png)

**Overview:** Turn web novels, Z-Library books (`EPUB`, `TXT`, `AZW3`, `MOBI`), and local TXT files into clean EPUBs with chapters and covers, then send them to your reading devices. Text processing, cover upscaling, and account sessions stay on your own computer.

---

## Two Editions

### Desktop App (Windows Client)
Built for finding books, editing chapter splits, managing a local library, and reading in the built-in `foliate-js` viewer (with Parchment, Ivory, and Night themes plus draggable side-by-side split tabs).

The built-in Z-Library source signs in from the top bar and keeps your session locally. When searching, it checks `EPUB` and `TXT` first; if fewer than two strong matches are found, it also searches `AZW3` and `MOBI`, unpacks the file locally without Calibre, removes duplicate leading chapter headings, and repacks it into your EPUB layout. If only PDF files exist, it tells you directly instead of forcing a messy conversion.

### Mobile Web Server (`web-server/`)
A local Node.js server built for phone browsers, organized into three tabs: **Download**, **Make**, and **Transfer**. You can add it to your iPhone Home Screen from Safari.

- **PIN access**: Protected by your own 6-digit PIN (locks for 5 minutes after 5 wrong tries, remembers signed-in browsers for 30 days).
- **In-page mobile Kindle sign-in**: Authorize Send to Kindle right inside the phone sheet—it streams an interactive Amazon login view where you tap and submit your email, password, and OTP directly from your phone, saving the session automatically (with a manual Cookie paste fallback if Chrome/Edge is absent). No desktop installation required.
- **Custom domain & background startup**: Public releases contain no personal domain, PIN, or tunnel ID. See [docs/TUNNEL_GUIDE.md](docs/TUNNEL_GUIDE.md) for wiring up a Spaceship domain with Cloudflare Tunnel and optional Windows background startup.

---

## Screenshots

### Desktop
| Download & Multi-Source Search | TXT Splitting & Cover Preview |
| :---: | :---: |
| ![Download](docs/screenshots/01-download.png) | ![Make](docs/screenshots/02-make.png) |
| **Four Transfer Channels** | **Draggable Split View** |
| ![Transfer](docs/screenshots/03-transfer-4ch.png) | ![Split Folio](docs/screenshots/05-split-folio.png) |

### Mobile Web Server (iPhone 390px)
| Download | Make | Transfer |
| :---: | :---: | :---: |
| <img src="docs/screenshots/09-mobile-download.png" width="230" alt="Mobile Download" /> | <img src="docs/screenshots/10-mobile-make.png" width="230" alt="Mobile Make" /> | <img src="docs/screenshots/11-mobile-transfer.png" width="230" alt="Mobile Transfer" /> |

---

## Downloads (v2.2.0)

Both packages on [Releases](https://github.com/systemsssx/systemo-ebook/releases/tag/v2.2.0) contain no personal data, cookies, domains, or proxy subscriptions. Extract to a writable folder (e.g. `D:\systemo-ebook`, not `C:\Program Files`):

| Edition | Archive | Size | How to Run | SHA256 |
| :--- | :--- | :--- | :--- | :--- |
| Desktop Full | `systemo-ebook-v2.2.0-desktop-win-x64.rar` | `266.7 MiB` (`339` files / `922.5 MB` unpacked) | Launch `EasyPub.exe` | `73AAC5133B620A2844ECA9DF8ABD3B6946815355EC05916571B69472C151910D` |
| Mobile Server | `systemo-ebook-v2.2.0-server-win-x64.rar` | `183.2 MiB` (`276` files / `666.6 MB` unpacked) | Install Node.js 18+ and run `start-server.cmd` (backend & Pandoc bundled, no Python needed) | `3EF6E3A50AB397746E7146CB9F1EEF1CC9E4BFD284FF90D0073D53847E135B59` |

### Running from Source
```powershell
# Desktop (Windows 10/11 x64, Node.js 18+, Python 3.11+, Electron 27)
pip install -r requirements.txt
npm install
npm start

# Mobile Server (reuses scripts in the parent directory)
cd web-server
copy .env.example .env
node server.js
```

---

## Disclaimer & Credits

This is a non-commercial personal project built for programming study and offline reading convenience—no ads, no paid courses, and no monetization. Please respect copyright, use generated files strictly for personal offline reading, and support authors on official platforms.

Built with [Electron](https://www.electronjs.org/), [foliate-js](https://github.com/johnfactotum/foliate-js), [@readium/css](https://github.com/readium/css), [Pandoc](https://pandoc.org/), [OpenCC](https://github.com/BYVoid/OpenCC), [heartleo/zlib](https://github.com/heartleo/zlib), [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/), and [PyInstaller](https://pyinstaller.org/). **All rights reserved.**
