'use strict';

/**
 * kindle_upload.js — Send to Kindle 独立授权（支持手机页内实时 Amazon 登录）与无头推书驱动
 *
 * 会话优先级：
 *   1. 服务端自有持久化会话 data/kindle-cookies.json（手机页内实时登录 或 粘贴 Cookie 验证保存，完全不依赖安装桌面版）；
 *   2. 自动兜底兼容电脑桌面版 EasyPub (%APPDATA%\easypub-new\Partitions\amazon\Network\Cookies)。
 *
 * 安全约束：
 *   - 严禁在日志、错误提示或控制台打印任何 Cookie 值或用户输入的账号/密码/验证码；
 *   - 所有登录、二次验证、人机校验均由用户本人在手机实时登录窗内手动完成，绝不绕过。
 */

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const cfg = require('./config');

const KINDLE_COOKIES_FILE = path.join(cfg.DATA_DIR, 'kindle-cookies.json');
const KINDLE_PROFILE_DIR = path.join(cfg.DATA_DIR, 'kindle-profile');

const REMOTE_VIEW_W = 390;
const REMOTE_VIEW_H = 580;
const REMOTE_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

const CHROME_CANDIDATES = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

let desktopProbeExpired = false;
let remoteSession = null; // 唯一活跃的手机页内 Amazon 登录会话

function findChromeBin() {
    return CHROME_CANDIDATES.find((p) => fs.existsSync(p)) || '';
}

function getElectronAmazonPaths() {
    const appData = process.env.APPDATA || '';
    const userData = path.join(appData, 'easypub-new');
    return {
        userData,
        cookiesDb: path.join(userData, 'Partitions', 'amazon', 'Network', 'Cookies'),
        stateFile: path.join(userData, 'stk-session.json')
    };
}

function loadServerCookieStore() {
    try {
        if (!fs.existsSync(KINDLE_COOKIES_FILE)) return null;
        const d = JSON.parse(fs.readFileSync(KINDLE_COOKIES_FILE, 'utf8'));
        if (d && Array.isArray(d.cookies) && d.cookies.length > 0) return d;
    } catch (e) {}
    return null;
}

function saveServerCookieStore(cookies, meta = {}) {
    const clean = (Array.isArray(cookies) ? cookies : [])
        .filter((c) => c && c.name && c.value && /amazon\./i.test(String(c.domain || '.amazon.com')))
        .map((c) => ({
            domain: String(c.domain || '.amazon.com').trim(),
            name: String(c.name).trim(),
            value: String(c.value),
            path: String(c.path || '/').trim() || '/',
            secure: c.secure !== false,
            httpOnly: Boolean(c.httpOnly),
            expires: typeof c.expires === 'number' && isFinite(c.expires) ? c.expires : -1,
            sameSite: c.sameSite || ''
        }));
    const payload = {
        authorized: meta.authorized !== false && clean.length > 0,
        source: meta.source || 'server',
        updatedAt: Date.now(),
        cookies: clean
    };
    const tmp = KINDLE_COOKIES_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tmp, KINDLE_COOKIES_FILE);
    desktopProbeExpired = false;
    return payload;
}

function markUnauthorized() {
    const store = loadServerCookieStore();
    if (store) {
        try {
            store.authorized = false;
            store.updatedAt = Date.now();
            const tmp = KINDLE_COOKIES_FILE + '.tmp';
            fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
            fs.renameSync(tmp, KINDLE_COOKIES_FILE);
        } catch (e) {}
    } else {
        desktopProbeExpired = true;
    }
}

function clearKindleAuth() {
    stopRemoteKindleAuth();
    try { if (fs.existsSync(KINDLE_COOKIES_FILE)) fs.unlinkSync(KINDLE_COOKIES_FILE); } catch (e) {}
    try { fs.rmSync(KINDLE_PROFILE_DIR, { recursive: true, force: true }); } catch (e) {}
    desktopProbeExpired = true;
    return getKindleAuthStatus();
}

function getKindleAuthStatus() {
    const hasBrowser = Boolean(findChromeBin());
    const authRunning = Boolean(remoteSession && remoteSession.state === 'active');

    const srv = loadServerCookieStore();
    if (srv) {
        return {
            authorized: Boolean(srv.authorized),
            source: srv.source || 'server',
            updatedAt: srv.updatedAt || 0,
            hasBrowser,
            hasCookieDb: true,
            authRunning
        };
    }

    const { cookiesDb, stateFile } = getElectronAmazonPaths();
    let desktopAuthorized = false;
    try {
        if (fs.existsSync(stateFile)) {
            const j = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
            if (j && j.authorized) desktopAuthorized = true;
        }
    } catch (e) {}
    const hasDb = fs.existsSync(cookiesDb);
    return {
        authorized: desktopAuthorized && hasDb && !desktopProbeExpired,
        source: hasDb ? 'desktop' : 'none',
        updatedAt: 0,
        hasBrowser,
        hasCookieDb: hasDb,
        authRunning
    };
}

/**
 * 解析用户粘贴的 Amazon Cookie（兼容 JSON 数组 / Netscape cookies.txt / 原始 Cookie 请求头）
 */
function parseCookieInput(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return [];

    if (text.startsWith('[') || text.startsWith('{')) {
        try {
            const parsed = JSON.parse(text);
            const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.cookies) ? parsed.cookies : []);
            const out = [];
            for (const c of arr) {
                if (!c || !c.name || c.value === undefined) continue;
                const domain = String(c.domain || '.amazon.com').trim();
                if (!/amazon\./i.test(domain)) continue;
                const exp = typeof c.expirationDate === 'number' ? c.expirationDate
                    : (typeof c.expires === 'number' ? c.expires : -1);
                out.push({
                    domain,
                    name: String(c.name).trim(),
                    value: String(c.value),
                    path: String(c.path || '/'),
                    secure: c.secure !== false,
                    httpOnly: Boolean(c.httpOnly),
                    expires: exp,
                    sameSite: String(c.sameSite || '')
                });
            }
            if (out.length) return out;
        } catch (e) {}
    }

    const lines = text.split(/\r?\n/);
    const netscape = [];
    for (let raw of lines) {
        let ln = raw.trim();
        if (!ln) continue;
        let httpOnly = false;
        if (ln.startsWith('#HttpOnly_')) {
            httpOnly = true;
            ln = ln.slice('#HttpOnly_'.length);
        } else if (ln.startsWith('#')) {
            continue;
        }
        const parts = ln.split('\t');
        if (parts.length >= 7) {
            const domain = parts[0].trim();
            if (!/amazon\./i.test(domain)) continue;
            const cpath = parts[2].trim() || '/';
            const secure = /^true$/i.test(parts[3].trim());
            const exp = parseInt(parts[4].trim(), 10);
            const name = parts[5].trim();
            const value = parts.slice(6).join('\t');
            if (name && value) {
                netscape.push({
                    domain,
                    name,
                    value,
                    path: cpath,
                    secure,
                    httpOnly,
                    expires: isFinite(exp) && exp > 0 ? exp : -1,
                    sameSite: ''
                });
            }
        }
    }
    if (netscape.length) return netscape;

    const cleaned = text.replace(/^cookie\s*:\s*/i, '').replace(/\r?\n/g, '; ');
    const headerCookies = [];
    for (const seg of cleaned.split(';')) {
        const s = seg.trim();
        const eq = s.indexOf('=');
        if (eq <= 0) continue;
        const name = s.slice(0, eq).trim();
        const value = s.slice(eq + 1).trim();
        if (name && value) {
            headerCookies.push({
                domain: '.amazon.com',
                name,
                value,
                path: '/',
                secure: true,
                httpOnly: false,
                expires: -1,
                sameSite: ''
            });
        }
    }
    return headerCookies;
}

function readAmazonCookiesFromElectron() {
    const { userData, cookiesDb } = getElectronAmazonPaths();
    if (!fs.existsSync(cookiesDb)) {
        return Promise.resolve({ ok: false, cookies: [], error: '尚未完成 Kindle 授权，请点「去授权」登录 Amazon' });
    }
    const pyCode = [
        'import base64, ctypes, ctypes.wintypes as wt, json, os, shutil, sqlite3, sys, tempfile, time',
        'ud, db = sys.argv[1], sys.argv[2]',
        'class BLOB(ctypes.Structure):',
        '    _fields_ = [("cbData", wt.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]',
        'def dpapi(data):',
        '    src = ctypes.create_string_buffer(data, len(data))',
        '    bi = BLOB(len(data), ctypes.cast(src, ctypes.POINTER(ctypes.c_char)))',
        '    bo = BLOB()',
        '    if not ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(bi), None, None, None, None, 0, ctypes.byref(bo)):',
        '        raise OSError("dpapi fail")',
        '    try: return ctypes.string_at(bo.pbData, bo.cbData)',
        '    finally: ctypes.windll.kernel32.LocalFree(bo.pbData)',
        'key = None',
        'try:',
        '    ls = json.load(open(os.path.join(ud, "Local State"), encoding="utf-8"))',
        '    enc = base64.b64decode(ls["os_crypt"]["encrypted_key"])',
        '    if enc[:5] == b"DPAPI": key = dpapi(enc[5:])',
        'except Exception: pass',
        'fd, tmp = tempfile.mkstemp(suffix=".db"); os.close(fd)',
        'shutil.copy2(db, tmp)',
        'out = []',
        'try:',
        '    con = sqlite3.connect(f"file:{tmp}?mode=ro", uri=True)',
        '    rows = con.execute("SELECT host_key, name, value, encrypted_value, path, is_secure, is_httponly, expires_utc, samesite FROM cookies WHERE host_key LIKE \'%amazon%\'").fetchall()',
        '    con.close()',
        '    now_1601 = int((time.time() + 11644473600) * 1000000)',
        '    for host, name, val, encb, cpath, sec, ho, exp, ss in rows:',
        '        if exp and exp < now_1601: continue',
        '        v = val or ""',
        '        if not v and encb:',
        '            try:',
        '                if encb[:3] in (b"v10", b"v11") and key:',
        '                    from cryptography.hazmat.primitives.ciphers.aead import AESGCM',
        '                    v = AESGCM(key).decrypt(encb[3:15], encb[15:], None).decode("utf-8", "replace")',
        '                else:',
        '                    v = dpapi(encb).decode("utf-8", "replace")',
        '            except Exception: v = ""',
        '        if v:',
        '            unix_exp = (exp / 1000000.0 - 11644473600) if exp else -1',
        '            out.append({"domain": host, "name": name, "value": v, "path": cpath or "/", "secure": bool(sec), "httpOnly": bool(ho), "expires": unix_exp, "sameSite": ss})',
        'finally:',
        '    try: os.remove(tmp)',
        '    except Exception: pass',
        'print(json.dumps(out, ensure_ascii=False))'
    ].join('\n');

    return new Promise((resolve) => {
        execFile(cfg.PYTHON_PATH, ['-X', 'utf8', '-B', '-c', pyCode, userData, cookiesDb], {
            encoding: 'utf8',
            maxBuffer: 10 * 1024 * 1024,
            timeout: 15000,
            windowsHide: true
        }, (err, stdout) => {
            if (err) {
                resolve({ ok: false, cookies: [], error: '尚未完成 Kindle 授权，请点「去授权」登录 Amazon' });
                return;
            }
            try {
                const list = JSON.parse(String(stdout || '[]').trim());
                if (!Array.isArray(list) || !list.length) {
                    resolve({ ok: false, cookies: [], error: 'Kindle 登录态为空，请点「去授权」登录 Amazon' });
                    return;
                }
                resolve({ ok: true, cookies: list, source: 'desktop' });
            } catch (e) {
                resolve({ ok: false, cookies: [], error: '解析 Kindle 会话失败' });
            }
        });
    });
}

async function resolveActiveCookies(overrideCookies = null) {
    if (Array.isArray(overrideCookies) && overrideCookies.length > 0) {
        return { ok: true, cookies: overrideCookies, source: 'override' };
    }
    const srv = loadServerCookieStore();
    if (srv && Array.isArray(srv.cookies) && srv.cookies.length > 0) {
        return { ok: true, cookies: srv.cookies, source: srv.source || 'server' };
    }
    return await readAmazonCookiesFromElectron();
}

function pickFreePort() {
    return new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.listen(0, '127.0.0.1', () => {
            const p = srv.address().port;
            srv.close(() => resolve(p));
        });
        srv.on('error', reject);
    });
}

function httpGetJson(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            const c = [];
            res.on('data', (d) => c.push(d));
            res.on('end', () => {
                try { resolve(JSON.parse(Buffer.concat(c).toString('utf8'))); } catch (e) { reject(e); }
            });
        }).on('error', reject);
    });
}

class CdpSession {
    constructor(wsUrl) {
        this.ws = new WebSocket(wsUrl);
        this.id = 0;
        this.pending = new Map();
        this.listeners = new Map();
        this.closed = false;
        this.ready = new Promise((resolve, reject) => {
            this.ws.addEventListener('open', resolve);
            this.ws.addEventListener('error', reject);
        });
        this.ws.addEventListener('close', () => {
            this.closed = true;
            for (const { reject } of this.pending.values()) {
                try { reject(new Error('CDP socket closed')); } catch (e) {}
            }
            this.pending.clear();
        });
        this.ws.addEventListener('message', (ev) => {
            try {
                const msg = JSON.parse(ev.data);
                if (msg.id && this.pending.has(msg.id)) {
                    const { resolve, reject } = this.pending.get(msg.id);
                    this.pending.delete(msg.id);
                    if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
                    else resolve(msg.result);
                } else if (msg.method && this.listeners.has(msg.method)) {
                    for (const fn of this.listeners.get(msg.method)) {
                        try { fn(msg.params); } catch (e) {}
                    }
                }
            } catch (e) {}
        });
    }
    on(method, fn) {
        if (!this.listeners.has(method)) this.listeners.set(method, []);
        this.listeners.get(method).push(fn);
    }
    send(method, params = {}) {
        if (this.closed) return Promise.reject(new Error('CDP closed'));
        const id = ++this.id;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            try {
                this.ws.send(JSON.stringify({ id, method, params }));
            } catch (e) {
                this.pending.delete(id);
                reject(e);
            }
        });
    }
    async evalJs(expr, userGesture = false) {
        const r = await this.send('Runtime.evaluate', {
            expression: expr,
            awaitPromise: true,
            returnByValue: true,
            userGesture: Boolean(userGesture)
        });
        return r && r.result ? r.result.value : undefined;
    }
    close() {
        this.closed = true;
        try { this.ws.close(); } catch (e) {}
    }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function killChromeTree(proc, cdp) {
    if (cdp) {
        try { cdp.send('Browser.close').catch(() => {}); } catch (e) {}
        try { cdp.close(); } catch (e) {}
    }
    if (proc && proc.pid) {
        try {
            if (process.platform === 'win32') {
                execFile('taskkill', ['/F', '/T', '/PID', String(proc.pid)], { windowsHide: true, timeout: 4000 }, () => {});
            }
        } catch (e) {}
        try { proc.kill(); } catch (e) {}
    }
}

function mapSameSite(ss) {
    if (ss === 1 || /^lax$/i.test(String(ss))) return 'Lax';
    if (ss === 2 || /^strict$/i.test(String(ss))) return 'Strict';
    if (/^none$/i.test(String(ss))) return 'None';
    return undefined;
}

async function sendFilesToKindle(filePaths = [], opts = {}) {
    const probeOnly = Boolean(opts.probeOnly);
    const onStep = typeof opts.onStep === 'function' ? opts.onStep : () => {};
    const files = (Array.isArray(filePaths) ? filePaths : [filePaths]).filter((f) => f && fs.existsSync(f));
    if (!probeOnly && !files.length) {
        return { ok: false, error: '没有可发送的 EPUB 文件' };
    }

    const chrome = findChromeBin();
    if (!chrome) {
        return { ok: false, error: '宿主机未检测到 Chrome / Edge，无法连接 Send to Kindle' };
    }

    onStep(10, '正在读取 Kindle 授权会话…');
    const ckRes = await resolveActiveCookies(opts.overrideCookies || null);
    if (!ckRes.ok) return { ok: false, needAuth: true, error: ckRes.error };

    const port = await pickFreePort();
    const tmpProf = path.join(os.tmpdir(), 'epweb-stk-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex'));
    fs.mkdirSync(tmpProf, { recursive: true });

    const args = [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${tmpProf}`,
        '--window-size=1100,820'
    ];
    if (opts.proxyUrl) {
        args.push(`--proxy-server=${opts.proxyUrl}`);
    }
    args.push('about:blank');

    const proc = spawn(chrome, args, { stdio: 'ignore', windowsHide: true });
    let cdp = null;

    try {
        let wsUrl = '';
        for (let i = 0; i < 40; i++) {
            try {
                const list = await httpGetJson(`http://127.0.0.1:${port}/json/list`);
                const pg = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
                if (pg) { wsUrl = pg.webSocketDebuggerUrl; break; }
            } catch (e) {}
            await sleep(200);
        }
        if (!wsUrl) return { ok: false, error: '无头浏览器启动超时' };

        cdp = new CdpSession(wsUrl);
        await cdp.ready;
        await cdp.send('Network.enable');
        await cdp.send('Page.enable');
        await cdp.send('DOM.enable');
        await cdp.send('Runtime.enable');

        await cdp.send('Network.setUserAgentOverride', {
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        });

        onStep(25, '正在载入 Send to Kindle 页面…');
        for (const c of ckRes.cookies) {
            const cleanHost = String(c.domain || '').replace(/^\./, '');
            const isHostPrefix = String(c.name || '').startsWith('__Host-');
            const cookieObj = {
                name: c.name,
                value: c.value,
                url: `https://${cleanHost}${c.path || '/'}`,
                path: c.path || '/',
                secure: Boolean(c.secure || isHostPrefix),
                httpOnly: Boolean(c.httpOnly)
            };
            if (!isHostPrefix && c.domain) cookieObj.domain = c.domain;
            const ss = mapSameSite(c.sameSite);
            if (ss) cookieObj.sameSite = ss;
            if (c.expires && c.expires > 0) cookieObj.expires = c.expires;
            try { await cdp.send('Network.setCookie', cookieObj); } catch (e) {}
        }

        await cdp.send('Page.navigate', { url: 'https://www.amazon.com/sendtokindle' });
        await sleep(5500);

        const st = await cdp.evalJs(`(() => {
            const isVis = (el) => {
                if (!el) return false;
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
                const r = el.getBoundingClientRect();
                return r.width > 8 && r.height > 8;
            };
            const signInWrap = document.querySelector('#s2k-home-wrapper-sign-in-view');
            const signInBtn = document.querySelector('#s2k-dnd-sign-in-button');
            const uploadWrap = document.querySelector('#s2k-home-wrapper-upload-view, #s2k-dnd-area-upload-view, [id*="upload-view"]');
            const buttons = Array.from(document.querySelectorAll('button,[role=button],a.button,a[role=button],input[type=submit]'))
                .map(b => ((b.innerText || b.value || b.textContent || '') + '').trim())
                .filter(s => s && s.length < 44);
            const hasSelectBtn = buttons.some(t => /(select files|add more files|choose files|drag and drop|选择文件|添加文件)/i.test(t));
            const onAuthUrl = /\\/ap\\/(signin|mfa|cvf|challenge)/i.test(location.href);
            const signInVis = isVis(signInWrap) || isVis(signInBtn);
            return {
                url: location.href,
                signIn: onAuthUrl || (signInVis && !isVis(uploadWrap) && !hasSelectBtn),
                uploadView: isVis(uploadWrap) || hasSelectBtn,
                fileInputs: document.querySelectorAll('input[type=file]').length,
                buttons: buttons.slice(0, 20)
            };
        })()`);

        if (!st || st.signIn) {
            if (!opts.overrideCookies) markUnauthorized();
            return { ok: false, needAuth: true, error: 'Kindle 授权已过期，请点「去授权」在手机上重新登录 Amazon', url: st && st.url };
        }
        if (probeOnly) {
            if (!opts.overrideCookies) desktopProbeExpired = false;
            return { ok: true, authorized: true, url: st.url, fileInputs: st.fileInputs, buttons: st.buttons };
        }

        onStep(52, '正在上传 EPUB 到 Amazon Send to Kindle…');
        await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
        let chooserBackendId = null;
        cdp.on('Page.fileChooserOpened', (params) => {
            if (params && params.backendNodeId) chooserBackendId = params.backendNodeId;
        });

        // 仅点击真正可见的 Remove all / Clear all
        await cdp.evalJs(`(() => {
            const isVis = (el) => {
                if (!el) return false;
                const cs = getComputedStyle(el);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
                const r = el.getBoundingClientRect();
                return r.width > 8 && r.height > 8;
            };
            const bs = Array.from(document.querySelectorAll('button,a,input[type=submit]'));
            for (const b of bs) {
                if (!isVis(b)) continue;
                const t = ((b.innerText || b.value || '') + '').trim();
                if (/^(remove all|clear all|清空|全部移除)$/i.test(t)) { b.click(); return t; }
            }
            return '';
        })()`, true);
        await sleep(600);

        const doc = await cdp.send('DOM.getDocument', { depth: -1 });
        const q = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type=file]' });
        if (q && q.nodeId) {
            await cdp.send('DOM.setFileInputFiles', { files, nodeId: q.nodeId });
        } else {
            // 定位真正可见的上传按钮（优先 Select files from device，绝不点隐藏的 Add more files）
            const targetBtn = await cdp.evalJs(`(() => {
                const isVis = (el) => {
                    if (!el) return false;
                    const cs = getComputedStyle(el);
                    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
                    const r = el.getBoundingClientRect();
                    return r.width > 12 && r.height > 12;
                };
                const bs = Array.from(document.querySelectorAll('button,a,input[type=submit],[role=button]'))
                    .filter((b) => isVis(b))
                    .map((b) => ({ el: b, t: ((b.innerText || b.value || b.textContent || '') + '').trim() }))
                    .filter((x) => x.t && x.t.length < 48);
                const pick = bs.find((x) => /(select files|choose files|选择文件)/i.test(x.t))
                    || bs.find((x) => /(add more files|browse|添加文件|上传)/i.test(x.t));
                if (!pick) return null;
                pick.el.scrollIntoView({ block: 'center', inline: 'center' });
                const r = pick.el.getBoundingClientRect();
                return { text: pick.t, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
            })()`, true);

            if (targetBtn && targetBtn.x > 0 && targetBtn.y > 0) {
                // 优先用真实 CDP 鼠标点击触发原生用户激活，唤醒 File Chooser
                await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: targetBtn.x, y: targetBtn.y, button: 'none', clickCount: 0 });
                await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: targetBtn.x, y: targetBtn.y, button: 'left', clickCount: 1 });
                await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: targetBtn.x, y: targetBtn.y, button: 'left', clickCount: 1 });
                for (let k = 0; k < 12 && !chooserBackendId; k++) await sleep(200);
            }

            // 兜底：带 userGesture: true 直接调用可见按钮 click()
            if (!chooserBackendId) {
                await cdp.evalJs(`(() => {
                    const isVis = (el) => {
                        if (!el) return false;
                        const cs = getComputedStyle(el);
                        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 12 && r.height > 12;
                    };
                    const bs = Array.from(document.querySelectorAll('button,a,input[type=submit],[role=button]')).filter(isVis);
                    const pick = bs.find((b) => /(select files|choose files|选择文件)/i.test(((b.innerText || b.value || '') + '').trim()))
                        || bs.find((b) => /(add more files|browse|添加文件|上传)/i.test(((b.innerText || b.value || '') + '').trim()));
                    if (pick) { pick.click(); return true; }
                    return false;
                })()`, true);
                for (let k = 0; k < 18 && !chooserBackendId; k++) await sleep(250);
            }

            if (chooserBackendId) {
                await cdp.send('DOM.setFileInputFiles', { files, backendNodeId: chooserBackendId });
            } else {
                // 再次检查点击后页面是否动态插入了 input[type=file]
                const doc2 = await cdp.send('DOM.getDocument', { depth: -1 });
                const q2 = await cdp.send('DOM.querySelector', { nodeId: doc2.root.nodeId, selector: 'input[type=file]' });
                if (q2 && q2.nodeId) {
                    await cdp.send('DOM.setFileInputFiles', { files, nodeId: q2.nodeId });
                } else {
                    return { ok: false, error: '未能在 Send to Kindle 页面定位上传入口（可点「检测状态」确认授权或重试）' };
                }
            }
        }

        onStep(76, '正在等待 Amazon 解析并点击发送…');
        let sent = false;
        let sendBtnText = '';
        for (let i = 0; i < 30; i++) {
            await sleep(1000);
            const found = await cdp.evalJs(`(() => {
                const isVis = (el) => {
                    if (!el) return false;
                    const cs = getComputedStyle(el);
                    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
                    const r = el.getBoundingClientRect();
                    return r.width > 12 && r.height > 12;
                };
                const bs = Array.from(document.querySelectorAll('button,[role=button],input[type=submit],a.button'));
                for (const b of bs) {
                    if (!isVis(b)) continue;
                    if (b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
                    const t = ((b.innerText || b.value || b.textContent || '') + '').trim();
                    if (/^(Send|Send to Kindle|发送|发送至 Kindle)$/i.test(t)) {
                        const r = b.getBoundingClientRect();
                        return { text: t, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
                    }
                }
                return null;
            })()`, true);
            if (found && found.text) {
                sendBtnText = found.text;
                if (opts.dryRun) {
                    return { ok: true, dryRun: true, sendButtonReady: true, sendButtonText: sendBtnText };
                }
                await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: found.x, y: found.y, button: 'none', clickCount: 0 });
                await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: found.x, y: found.y, button: 'left', clickCount: 1 });
                await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: found.x, y: found.y, button: 'left', clickCount: 1 });
                sent = true;
                break;
            }
        }

        if (!sent) {
            return { ok: false, error: '等待 Send 按钮超时，请确认网络畅通后重试' };
        }
        await sleep(1800);
        console.log(`[easypub_web] Kindle upload sent (${files.length} file(s), btn=${sendBtnText})`);
        onStep(100, '已推送到 Kindle 云端');
        return { ok: true, sent: true, note: '已发送到 Amazon（通常 1 分钟内出现在 Kindle）' };
    } catch (err) {
        return { ok: false, error: err.message || String(err) };
    } finally {
        killChromeTree(proc, cdp);
        await sleep(500);
        try { fs.rmSync(tmpProf, { recursive: true, force: true }); } catch (e) {}
    }
}

async function probeKindleAuth(opts = {}) {
    const res = await sendFilesToKindle([], { probeOnly: true, proxyUrl: opts.proxyUrl || '' });
    if (res.ok && res.authorized) {
        const srv = loadServerCookieStore();
        if (srv && !srv.authorized) {
            saveServerCookieStore(srv.cookies, { source: srv.source || 'server', authorized: true });
        }
    }
    return Object.assign({}, res, { status: getKindleAuthStatus() });
}

async function importKindleCookies(cookieText, opts = {}) {
    const cookies = parseCookieInput(cookieText);
    if (!cookies.length) {
        return { ok: false, error: '未识别到有效的 Amazon Cookie（支持 JSON、Netscape cookies.txt 或 Cookie 请求头）' };
    }
    const probe = await sendFilesToKindle([], {
        probeOnly: true,
        overrideCookies: cookies,
        proxyUrl: opts.proxyUrl || ''
    });
    if (!probe.ok || !probe.authorized) {
        return {
            ok: false,
            error: probe.needAuth
                ? '验证未通过：Cookie 已过期或未包含 Amazon 登录态，请重新登录后导出'
                : (probe.error || '验证 Amazon Cookie 失败')
        };
    }
    saveServerCookieStore(cookies, { source: 'cookie', authorized: true });
    return {
        ok: true,
        authorized: true,
        cookieCount: cookies.length,
        status: getKindleAuthStatus()
    };
}

// ============================================================================
// 手机页内实时 Amazon 登录窗口（CDP 手机视口画面推流 + 触控/输入中转）
// ============================================================================

function stopRemoteKindleAuth() {
    const sess = remoteSession;
    if (!sess) return { ok: true };
    remoteSession = null;
    if (sess.pollTimer) clearInterval(sess.pollTimer);
    if (sess.cdp) {
        try { sess.cdp.send('Page.stopScreencast').catch(() => {}); } catch (e) {}
    }
    killChromeTree(sess.proc, sess.cdp);
    if (sess.tmpProf) {
        setTimeout(() => {
            try { fs.rmSync(sess.tmpProf, { recursive: true, force: true }); } catch (e) {}
        }, 600);
    }
    if (sess.state === 'active') sess.state = 'closed';
    return { ok: true };
}

async function captureFreshFrame(sess) {
    if (!sess || !sess.cdp || sess.cdp.closed || sess.state !== 'active') return;
    try {
        const snap = await sess.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 78 });
        if (snap && snap.data) {
            sess.lastFrame = Buffer.from(snap.data, 'base64');
            sess.frameSeq += 1;
            sess.lastFrameAt = Date.now();
        }
    } catch (e) {}
}

async function inspectFocusedInput(cdp) {
    try {
        const info = await cdp.evalJs(`(() => {
            const el = document.activeElement;
            if (!el) return { isInput: false };
            const tag = (el.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea') {
                const tp = (el.getAttribute('type') || 'text').toLowerCase();
                if (['button','submit','checkbox','radio','hidden','file'].includes(tp)) {
                    return { isInput: false };
                }
                return {
                    isInput: true,
                    type: tp,
                    placeholder: String(el.getAttribute('placeholder') || el.getAttribute('aria-label') || '').slice(0, 48),
                    name: String(el.getAttribute('name') || el.id || '').slice(0, 32),
                    valueLen: String(el.value || '').length
                };
            }
            return { isInput: false };
        })()`);
        return info || { isInput: false };
    } catch (e) {
        return { isInput: false };
    }
}

async function collectAmazonCookiesFromCdp(cdp) {
    const merged = new Map();
    const ingest = (arr) => {
        if (!Array.isArray(arr)) return;
        for (const c of arr) {
            if (!c || !c.name || !c.value) continue;
            const dom = String(c.domain || '');
            if (!/amazon\./i.test(dom)) continue;
            merged.set(`${dom}|${c.path || '/'}|${c.name}`, c);
        }
    };
    try {
        const g1 = await cdp.send('Network.getAllCookies');
        if (g1 && g1.cookies) ingest(g1.cookies);
    } catch (e) {}
    try {
        const g2 = await cdp.send('Storage.getCookies');
        if (g2 && g2.cookies) ingest(g2.cookies);
    } catch (e) {}
    return Array.from(merged.values());
}

function hasAmazonAuthCookie(cookies) {
    if (!Array.isArray(cookies) || !cookies.length) return false;
    const names = new Set(cookies.map((c) => String(c.name || '').toLowerCase()));
    for (const n of names) {
        if (/^(at-|sess-at-|x-|sst-)/.test(n) || n === 'session-token') return true;
    }
    return false;
}

function finalizeRemoteAuthSuccess(sess, amazonCookies, sourceLabel = 'remote') {
    saveServerCookieStore(amazonCookies, { source: sourceLabel, authorized: true });
    console.log(`[easypub_web] Kindle auth saved (${amazonCookies.length} cookies, source=${sourceLabel})`);
    sess.state = 'authorized';
    sess.lastFrame = null;
    if (sess.pollTimer) clearInterval(sess.pollTimer);
    try { sess.cdp.send('Page.stopScreencast').catch(() => {}); } catch (e) {}
    killChromeTree(sess.proc, sess.cdp);
    const tmpProf = sess.tmpProf;
    setTimeout(() => {
        try { fs.rmSync(tmpProf, { recursive: true, force: true }); } catch (e) {}
        if (remoteSession === sess) remoteSession = null;
    }, 15000);
    if (typeof sess.onUpdate === 'function') {
        sess.onUpdate({ event: 'authorized', ok: true, status: getKindleAuthStatus() });
    }
}

async function startRemoteKindleAuth(opts = {}) {
    const chrome = findChromeBin();
    if (!chrome) {
        return { ok: false, error: '宿主机未检测到 Chrome / Edge，请改用底部「粘贴 Cookie」授权' };
    }

    // 停掉可能残留的旧登录会话
    stopRemoteKindleAuth();

    const onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : () => {};
    const port = await pickFreePort();
    const tmpProf = path.join(os.tmpdir(), 'epweb-stk-remote-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex'));
    fs.mkdirSync(tmpProf, { recursive: true });

    const args = [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${tmpProf}`,
        `--window-size=${REMOTE_VIEW_W},${REMOTE_VIEW_H}`
    ];
    if (opts.proxyUrl) {
        args.push(`--proxy-server=${opts.proxyUrl}`);
    }
    args.push('about:blank');

    const proc = spawn(chrome, args, { stdio: 'ignore', windowsHide: true });
    let cdp = null;

    try {
        let wsUrl = '';
        for (let i = 0; i < 45; i++) {
            if (proc.exitCode !== null) break;
            try {
                const list = await httpGetJson(`http://127.0.0.1:${port}/json/list`);
                const pg = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
                if (pg) { wsUrl = pg.webSocketDebuggerUrl; break; }
            } catch (e) {}
            await sleep(200);
        }
        if (!wsUrl) {
            killChromeTree(proc, null);
            setTimeout(() => { try { fs.rmSync(tmpProf, { recursive: true, force: true }); } catch (e) {} }, 500);
            return { ok: false, error: '启动 Amazon 登录页超时，请重试' };
        }

        cdp = new CdpSession(wsUrl);
        await cdp.ready;
        await cdp.send('Network.enable');
        await cdp.send('Page.enable');
        await cdp.send('Runtime.enable');

        // 设为 390x580 标准 Chrome 移动视口（匹配同源 Blink 内核，无桌面滚动条，首屏完整显示 Sign in 按钮）
        await cdp.send('Network.setUserAgentOverride', {
            userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
            platform: 'Linux armv8l'
        });
        await cdp.send('Emulation.setDeviceMetricsOverride', {
            width: REMOTE_VIEW_W,
            height: REMOTE_VIEW_H,
            deviceScaleFactor: 2,
            mobile: true,
            screenWidth: REMOTE_VIEW_W,
            screenHeight: REMOTE_VIEW_H
        });
        await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });

        const sess = {
            id: 'r_' + Date.now(),
            proc,
            cdp,
            tmpProf,
            onUpdate,
            state: 'active', // active | authorized | closed
            width: REMOTE_VIEW_W,
            height: REMOTE_VIEW_H,
            lastFrame: null,
            frameSeq: 0,
            lastFrameAt: 0,
            lastActivity: Date.now(),
            pageUrl: '',
            focused: { isInput: false },
            redirectedToS2kOnce: false,
            pollTimer: null
        };
        remoteSession = sess;

        cdp.on('Page.screencastFrame', (params) => {
            if (!params || !params.data) return;
            try {
                cdp.send('Page.screencastFrameAck', { sessionId: params.sessionId }).catch(() => {});
            } catch (e) {}
            if (remoteSession !== sess || sess.state !== 'active') return;
            sess.lastFrame = Buffer.from(params.data, 'base64');
            sess.frameSeq += 1;
            sess.lastFrameAt = Date.now();
        });

        await cdp.send('Page.startScreencast', {
            format: 'jpeg',
            quality: 76,
            maxWidth: REMOTE_VIEW_W * 2,
            maxHeight: REMOTE_VIEW_H * 2,
            everyNthFrame: 1
        });

        await cdp.send('Page.navigate', { url: 'https://www.amazon.com/sendtokindle' });

        // 后台周期检查：自动跳过着陆页的 Sign in 按钮、检测登录成功抓 Cookie、空闲超时自动回收
        let checking = false;
        sess.pollTimer = setInterval(async () => {
            if (remoteSession !== sess || sess.state !== 'active' || checking) return;
            if (Date.now() - sess.lastActivity > REMOTE_IDLE_TIMEOUT_MS) {
                stopRemoteKindleAuth();
                onUpdate({ event: 'timeout', status: getKindleAuthStatus() });
                return;
            }
            checking = true;
            try {
                const st = await cdp.evalJs(`(() => {
                    const isVis = (el) => {
                        if (!el) return false;
                        const cs = getComputedStyle(el);
                        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
                        const r = el.getBoundingClientRect();
                        return r.width > 8 && r.height > 8;
                    };
                    const el = document.activeElement;
                    let focused = { isInput: false };
                    if (el) {
                        const tag = (el.tagName || '').toLowerCase();
                        if (tag === 'input' || tag === 'textarea') {
                            const tp = (el.getAttribute('type') || 'text').toLowerCase();
                            if (!['button','submit','checkbox','radio','hidden','file'].includes(tp)) {
                                focused = {
                                    isInput: true,
                                    type: tp,
                                    placeholder: String(el.getAttribute('placeholder') || el.getAttribute('aria-label') || '').slice(0, 48)
                                };
                            }
                        }
                    }
                    const signInWrap = document.querySelector('#s2k-home-wrapper-sign-in-view');
                    const signInBtn = document.querySelector('#s2k-dnd-sign-in-button');
                    const uploadWrap = document.querySelector('#s2k-home-wrapper-upload-view, #s2k-dnd-area-upload-view, [id*="upload-view"], [id*="select-files"]');
                    const btnTexts = Array.from(document.querySelectorAll('button,a,[role=button],input[type=submit]'))
                        .map(b => ((b.innerText || b.value || '') + '').trim())
                        .filter(s => s && s.length < 48);
                    const hasSelectFiles = btnTexts.some(t => /(select files|add more files|choose files|drag and drop|选择文件|添加文件)/i.test(t));
                    const onAuthFlow = /\\/ap\\/(signin|mfa|cvf|challenge|register|forgotpassword)/i.test(location.href);
                    const signInVis = isVis(signInWrap) || isVis(signInBtn);
                    return {
                        url: location.href,
                        isAmazon: /amazon\\.[^/]+/i.test(location.href),
                        isS2k: /amazon\\.[^/]+\\/(gp\\/)?sendtokindle/i.test(location.href),
                        onAuthFlow,
                        signIn: onAuthFlow || (signInVis && !isVis(uploadWrap) && !hasSelectFiles),
                        uploadView: isVis(uploadWrap) || hasSelectFiles,
                        fileInputs: document.querySelectorAll('input[type=file]').length,
                        ready: document.readyState,
                        focused
                    };
                })()`);
                if (!st) return;
                const prevUrl = sess.pageUrl;
                sess.pageUrl = String(st.url || '');
                if (st.focused) sess.focused = st.focused;
                if (sess.pageUrl && sess.pageUrl !== prevUrl) {
                    try {
                        const u = new URL(sess.pageUrl);
                        console.log(`[easypub_web] Kindle remote nav: ${u.host}${u.pathname} (isS2k=${st.isS2k}, signIn=${st.signIn}, uploadView=${st.uploadView}, fileInputs=${st.fileInputs})`);
                    } catch (e) {}
                }

                // 检测是否已完成登录：
                // 情况 1：已停留在 Send to Kindle 传书界面（注意：页面默认可能无 input[type=file]，需同时认 uploadView / Select files 按钮 / 核心认证 Cookie）
                if (st.isS2k && !st.onAuthFlow && !st.signIn) {
                    const amazonCookies = await collectAmazonCookiesFromCdp(cdp);
                    if (amazonCookies.length > 0 && (st.uploadView || st.fileInputs > 0 || hasAmazonAuthCookie(amazonCookies))) {
                        finalizeRemoteAuthSuccess(sess, amazonCookies, 'remote');
                        return;
                    }
                }

                // 情况 2：已通过 Amazon 登录且离开 /ap/ 验证页，但落在了 Amazon 首页/账号页（未自动跳回 sendtokindle）
                if (st.isAmazon && !st.isS2k && !st.onAuthFlow && !sess.redirectedToS2kOnce) {
                    const amazonCookies = await collectAmazonCookiesFromCdp(cdp);
                    if (hasAmazonAuthCookie(amazonCookies)) {
                        sess.redirectedToS2kOnce = true;
                        await cdp.send('Page.navigate', { url: 'https://www.amazon.com/sendtokindle' });
                        await sleep(1200);
                        await captureFreshFrame(sess);
                        return;
                    }
                }

                // 若长时间未收到新帧，主动补截一帧保证手机画面实时刷新
                if (!sess.lastFrame || (Date.now() - sess.lastFrameAt > 2500)) {
                    await captureFreshFrame(sess);
                }
            } catch (e) {
            } finally {
                checking = false;
            }
        }, 1400);

        // 等待首帧就绪（最多 4 秒）
        for (let i = 0; i < 16 && !sess.lastFrame; i++) {
            await sleep(250);
        }
        if (!sess.lastFrame) {
            await captureFreshFrame(sess);
        }

        onUpdate({ event: 'started', status: getKindleAuthStatus() });
        return {
            ok: true,
            sessionId: sess.id,
            width: REMOTE_VIEW_W,
            height: REMOTE_VIEW_H,
            status: getKindleAuthStatus()
        };
    } catch (err) {
        killChromeTree(proc, cdp);
        setTimeout(() => { try { fs.rmSync(tmpProf, { recursive: true, force: true }); } catch (e) {} }, 500);
        return { ok: false, error: err.message || '启动 Amazon 登录页失败' };
    }
}

function getRemoteKindleFrame() {
    if (!remoteSession) {
        return { state: 'closed', frame: null, seq: 0, pageUrl: '', width: REMOTE_VIEW_W, height: REMOTE_VIEW_H, focused: { isInput: false } };
    }
    remoteSession.lastActivity = Date.now();
    return {
        state: remoteSession.state,
        frame: remoteSession.lastFrame,
        seq: remoteSession.frameSeq,
        pageUrl: remoteSession.pageUrl || '',
        width: remoteSession.width,
        height: remoteSession.height,
        focused: remoteSession.focused || { isInput: false }
    };
}

async function sendRemoteKindleInput(payload = {}) {
    const sess = remoteSession;
    if (!sess || sess.state !== 'active' || !sess.cdp || sess.cdp.closed) {
        return { ok: false, state: sess ? sess.state : 'closed', error: '登录会话已结束，请重新打开' };
    }
    sess.lastActivity = Date.now();
    const cdp = sess.cdp;
    const action = String(payload.action || '').toLowerCase();

    try {
        if (action === 'tap') {
            const x = Math.max(0, Math.min(sess.width - 1, Math.round(Number(payload.x) || 0)));
            const y = Math.max(0, Math.min(sess.height - 1, Math.round(Number(payload.y) || 0)));
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', clickCount: 0 });
            await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
            await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
            await sleep(200);
            const focused = await inspectFocusedInput(cdp);
            sess.focused = focused;
            await captureFreshFrame(sess);
            return { ok: true, state: sess.state, focused };
        }

        if (action === 'text') {
            // 严禁记录 payload.text 到任何日志
            const text = String(payload.text || '');
            if (payload.clearFirst) {
                await cdp.evalJs(`(() => {
                    const el = document.activeElement;
                    if (el && ('value' in el)) {
                        el.value = '';
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                })()`);
            }
            if (text) {
                await cdp.send('Input.insertText', { text });
            }
            if (payload.submit) {
                await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
                await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
            }
            await sleep(220);
            await captureFreshFrame(sess);
            return { ok: true, state: sess.state };
        }

        if (action === 'key') {
            const k = String(payload.key || '');
            if (k === 'Backspace') {
                await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
                await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8, nativeVirtualKeyCode: 8 });
            } else if (k === 'Enter') {
                await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
                await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
            } else if (k === 'Clear') {
                await cdp.evalJs(`(() => {
                    const el = document.activeElement;
                    if (el && ('value' in el)) {
                        el.value = '';
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                })()`);
            }
            await sleep(180);
            await captureFreshFrame(sess);
            return { ok: true, state: sess.state };
        }

        if (action === 'scroll') {
            const dy = Math.max(-600, Math.min(600, Number(payload.dy) || 220));
            await cdp.send('Input.dispatchMouseEvent', {
                type: 'mouseWheel',
                x: Math.round(sess.width / 2),
                y: Math.round(sess.height / 2),
                deltaX: 0,
                deltaY: dy
            });
            await sleep(220);
            await captureFreshFrame(sess);
            return { ok: true, state: sess.state };
        }

        if (action === 'reload') {
            await cdp.send('Page.reload', { ignoreCache: false });
            await sleep(400);
            await captureFreshFrame(sess);
            return { ok: true, state: sess.state };
        }

        if (action === 'back') {
            await cdp.evalJs('history.back()');
            await sleep(300);
            await captureFreshFrame(sess);
            return { ok: true, state: sess.state };
        }

        return { ok: false, error: '不支持的操作类型' };
    } catch (err) {
        return { ok: false, state: sess.state, error: err.message || '操作失败' };
    }
}

async function confirmRemoteKindleAuth() {
    const sess = remoteSession;
    if (!sess || sess.state !== 'active' || !sess.cdp || sess.cdp.closed) {
        return { ok: false, error: '当前没有运行中的 Amazon 登录窗口，请先打开登录页' };
    }
    sess.lastActivity = Date.now();
    try {
        let amazonCookies = await collectAmazonCookiesFromCdp(sess.cdp);
        if (!hasAmazonAuthCookie(amazonCookies)) {
            return { ok: false, error: '尚未检测到 Amazon 登录凭证，请确认已在上方页面完成登录' };
        }
        // 若当前不在 sendtokindle 页，顺带跳转一次拿全 Send to Kindle 所需的全部 Cookie
        if (!/amazon\.[^/]+\/(gp\/)?sendtokindle/i.test(sess.pageUrl || '')) {
            await sess.cdp.send('Page.navigate', { url: 'https://www.amazon.com/sendtokindle' });
            await sleep(2800);
            const refreshed = await collectAmazonCookiesFromCdp(sess.cdp);
            if (refreshed.length >= amazonCookies.length) amazonCookies = refreshed;
        }
        finalizeRemoteAuthSuccess(sess, amazonCookies, 'remote');
        return { ok: true, authorized: true, cookieCount: amazonCookies.length, status: getKindleAuthStatus() };
    } catch (err) {
        return { ok: false, error: err.message || '保存授权失败，请重试' };
    }
}

module.exports = {
    getKindleAuthStatus,
    sendFilesToKindle,
    probeKindleAuth,
    importKindleCookies,
    startRemoteKindleAuth,
    getRemoteKindleFrame,
    sendRemoteKindleInput,
    confirmRemoteKindleAuth,
    stopRemoteKindleAuth,
    clearKindleAuth,
    parseCookieInput
};
