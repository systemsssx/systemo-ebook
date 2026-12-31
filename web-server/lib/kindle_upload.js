'use strict';

/**
 * kindle_upload.js — Send to Kindle 独立授权与无头推书驱动
 *
 * 会话优先级：
 *   1. 服务端自有持久化会话 data/kindle-cookies.json（支持电脑可视弹窗一键授权 & 手机端远程粘贴 Cookie 授权，完全不依赖安装桌面版 EasyPub）；
 *   2. 自动兜底兼容电脑桌面版 EasyPub (%APPDATA%\easypub-new\Partitions\amazon\Network\Cookies)。
 *
 * 安全约束：
 *   - 严禁在日志、错误提示或控制台打印任何 Cookie 值；
 *   - 遇到登录墙、二次验证或人机校验由用户在官方登录页手动完成，绝不绕过。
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

const CHROME_CANDIDATES = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];

let desktopProbeExpired = false;
let activeAuthBrowser = null; // { proc, startedAt }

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
    try { if (fs.existsSync(KINDLE_COOKIES_FILE)) fs.unlinkSync(KINDLE_COOKIES_FILE); } catch (e) {}
    try { fs.rmSync(KINDLE_PROFILE_DIR, { recursive: true, force: true }); } catch (e) {}
    desktopProbeExpired = true;
    return getKindleAuthStatus();
}

function getKindleAuthStatus() {
    const hasBrowser = Boolean(findChromeBin());
    const authRunning = Boolean(activeAuthBrowser && activeAuthBrowser.proc && !activeAuthBrowser.proc.killed);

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

    // 1. JSON 格式（Cookie-Editor / EditThisCookie 等浏览器插件导出）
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

    // 2. Netscape cookies.txt 格式（制表符分隔 7 列）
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

    // 3. 原始 Cookie 请求头（name=val; name2=val2）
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
        return Promise.resolve({ ok: false, cookies: [], error: '尚未完成 Kindle 授权，请点「授权」登录 Amazon' });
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
                resolve({ ok: false, cookies: [], error: '无法读取电脑端 Kindle 会话，请点「授权」重新登录 Amazon' });
                return;
            }
            try {
                const list = JSON.parse(String(stdout || '[]').trim());
                if (!Array.isArray(list) || !list.length) {
                    resolve({ ok: false, cookies: [], error: 'Kindle 登录态为空，请点「授权」登录 Amazon' });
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
        this.ready = new Promise((resolve, reject) => {
            this.ws.addEventListener('open', resolve);
            this.ws.addEventListener('error', reject);
        });
        this.ws.addEventListener('message', (ev) => {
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
        });
    }
    on(method, fn) {
        if (!this.listeners.has(method)) this.listeners.set(method, []);
        this.listeners.get(method).push(fn);
    }
    send(method, params = {}) {
        const id = ++this.id;
        return new Promise((resolve, reject) => {
            this.pending.set(id, { resolve, reject });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }
    async evalJs(expr) {
        const r = await this.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
        return r && r.result ? r.result.value : undefined;
    }
    close() { try { this.ws.close(); } catch (e) {} }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
        '--disable-blink-features=AutomationControlled',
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
            const cookieObj = {
                name: c.name,
                value: c.value,
                domain: c.domain,
                url: `https://${cleanHost}${c.path || '/'}`,
                path: c.path || '/',
                secure: Boolean(c.secure),
                httpOnly: Boolean(c.httpOnly)
            };
            const ss = mapSameSite(c.sameSite);
            if (ss) cookieObj.sameSite = ss;
            if (c.expires && c.expires > 0) cookieObj.expires = c.expires;
            try { await cdp.send('Network.setCookie', cookieObj); } catch (e) {}
        }

        await cdp.send('Page.navigate', { url: 'https://www.amazon.com/sendtokindle' });
        await sleep(5500);

        const st = await cdp.evalJs(`(() => ({
            url: location.href,
            signIn: Boolean(document.querySelector('#s2k-home-wrapper-sign-in-view')) || /ap\\/signin/i.test(location.href),
            fileInputs: document.querySelectorAll('input[type=file]').length,
            buttons: Array.from(document.querySelectorAll('button,[role=button],a.button,a[role=button]'))
                .map(b => (b.innerText || b.textContent || '').trim())
                .filter(s => s && s.length < 36).slice(0, 20)
        }))()`);

        if (!st || st.signIn) {
            if (!opts.overrideCookies) markUnauthorized();
            return { ok: false, needAuth: true, error: 'Kindle 授权已过期，请点击「授权」重新登录 Amazon', url: st && st.url };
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

        await cdp.evalJs(`(() => {
            const bs = Array.from(document.querySelectorAll('button,a,input[type=submit]'));
            for (const b of bs) {
                const t = ((b.innerText || b.value || '') + '').trim();
                if (/^(remove all|clear all|清空|全部移除)$/i.test(t)) { b.click(); return true; }
            }
            return false;
        })()`);
        await sleep(600);

        const doc = await cdp.send('DOM.getDocument', { depth: -1 });
        const q = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type=file]' });
        if (q && q.nodeId) {
            await cdp.send('DOM.setFileInputFiles', { files, nodeId: q.nodeId });
        } else {
            await cdp.evalJs(`(() => {
                const re = /(select files|add more files|choose files|browse|选择文件|添加文件|上传)/i;
                const bs = Array.from(document.querySelectorAll('button,a,input[type=submit],[role=button]'));
                for (const b of bs) {
                    const t = ((b.innerText || b.value || '') + '').trim();
                    if (t && t.length < 40 && re.test(t)) { b.click(); return t; }
                }
                return '';
            })()`);
            for (let k = 0; k < 25 && !chooserBackendId; k++) await sleep(300);
            if (!chooserBackendId) {
                return { ok: false, error: '未能在 Send to Kindle 页面定位上传入口（可开启设置中的加速节点后重试）' };
            }
            await cdp.send('DOM.setFileInputFiles', { files, backendNodeId: chooserBackendId });
        }

        onStep(76, '正在等待 Amazon 解析并点击发送…');
        let sent = false;
        for (let i = 0; i < 30; i++) {
            await sleep(1000);
            const clicked = await cdp.evalJs(`(() => {
                const bs = Array.from(document.querySelectorAll('button,[role=button],input[type=submit],a.button'));
                for (const b of bs) {
                    const t = ((b.innerText || b.value || '') + '').trim();
                    if (/^(Send|Send to Kindle|发送|发送至 Kindle)/i.test(t) && !b.disabled) { b.click(); return t; }
                }
                return '';
            })()`);
            if (clicked) { sent = true; break; }
        }

        if (!sent) {
            return { ok: false, error: '等待 Send 按钮超时，请确认网络畅通后重试' };
        }
        await sleep(1800);
        onStep(100, '已推送到 Kindle 云端');
        return { ok: true, sent: true, note: '已发送到 Amazon（通常 1 分钟内出现在 Kindle）' };
    } catch (err) {
        return { ok: false, error: err.message || String(err) };
    } finally {
        if (cdp) cdp.close();
        try { proc.kill(); } catch (e) {}
        await sleep(300);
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
        return { ok: false, error: '未识别到有效的 Amazon Cookie（支持 Netscape cookies.txt、JSON 或 Cookie 请求头）' };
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
                ? '验证未通过：Cookie 已过期或未包含 Amazon 登录态，请重新登录 amazon.com/sendtokindle 后导出'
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

/**
 * 在宿主机弹出可视 Chrome/Edge 窗口打开官方 Send to Kindle 页面，
 * 用户手动登录（含二次验证/人机校验）后自动捕获保存 Amazon 会话并关闭窗口。
 */
async function startBrowserKindleAuth(opts = {}) {
    const chrome = findChromeBin();
    if (!chrome) {
        return { ok: false, error: '宿主机未检测到 Chrome / Edge，请改用「粘贴 Amazon Cookie」授权' };
    }
    if (activeAuthBrowser && activeAuthBrowser.proc && !activeAuthBrowser.proc.killed) {
        return { ok: true, alreadyRunning: true, message: '电脑端 Amazon 授权窗口已打开，请在电脑上完成登录', status: getKindleAuthStatus() };
    }

    const onUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : () => {};
    fs.mkdirSync(KINDLE_PROFILE_DIR, { recursive: true });
    const port = await pickFreePort();

    const args = [
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${KINDLE_PROFILE_DIR}`,
        '--window-size=980,760',
        'https://www.amazon.com/sendtokindle'
    ];
    if (opts.proxyUrl) {
        args.push(`--proxy-server=${opts.proxyUrl}`);
    }

    const proc = spawn(chrome, args, { stdio: 'ignore', windowsHide: false });
    activeAuthBrowser = { proc, startedAt: Date.now() };
    onUpdate({ event: 'started', status: getKindleAuthStatus() });

    (async () => {
        let cdp = null;
        try {
            let wsUrl = '';
            for (let i = 0; i < 40; i++) {
                if (proc.exitCode !== null) break;
                try {
                    const list = await httpGetJson(`http://127.0.0.1:${port}/json/list`);
                    const pg = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
                    if (pg) { wsUrl = pg.webSocketDebuggerUrl; break; }
                } catch (e) {}
                await sleep(250);
            }
            if (!wsUrl) return;

            cdp = new CdpSession(wsUrl);
            await cdp.ready;
            await cdp.send('Network.enable');
            await cdp.send('Runtime.enable');

            const deadline = Date.now() + 5 * 60 * 1000;
            while (Date.now() < deadline && proc.exitCode === null) {
                await sleep(2000);
                try {
                    const st = await cdp.evalJs(`(() => ({
                        url: location.href,
                        isS2k: /amazon\\.[^/]+\\/sendtokindle/i.test(location.href),
                        signIn: Boolean(document.querySelector('#s2k-home-wrapper-sign-in-view')) || /ap\\/signin/i.test(location.href),
                        fileInputs: document.querySelectorAll('input[type=file]').length
                    }))()`);
                    if (st && st.isS2k && !st.signIn && st.fileInputs > 0) {
                        let got = null;
                        try { got = await cdp.send('Storage.getCookies'); } catch (e) {}
                        if (!got || !Array.isArray(got.cookies)) {
                            got = await cdp.send('Network.getAllCookies');
                        }
                        const amazonCookies = ((got && got.cookies) || []).filter((c) => c && c.name && c.value && /amazon\./i.test(String(c.domain || '')));
                        if (amazonCookies.length > 0) {
                            saveServerCookieStore(amazonCookies, { source: 'browser', authorized: true });
                            try { proc.kill(); } catch (e) {}
                            onUpdate({ event: 'authorized', ok: true, status: getKindleAuthStatus() });
                            return;
                        }
                    }
                } catch (e) {
                    // 页面跳转期间 Runtime 可能短暂中断，继续轮询
                }
            }
        } catch (e) {
        } finally {
            if (cdp) cdp.close();
            if (activeAuthBrowser && activeAuthBrowser.proc === proc) {
                activeAuthBrowser = null;
            }
            onUpdate({ event: 'ended', status: getKindleAuthStatus() });
        }
    })();

    return {
        ok: true,
        started: true,
        message: '已在电脑打开 Amazon 官方 Send to Kindle 登录窗口，登录完成后自动保存并同步到手机',
        status: getKindleAuthStatus()
    };
}

module.exports = {
    getKindleAuthStatus,
    sendFilesToKindle,
    probeKindleAuth,
    importKindleCookies,
    startBrowserKindleAuth,
    clearKindleAuth,
    parseCookieInput
};
