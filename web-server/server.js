'use strict';

/**
 * server.js — EasyPub 掌上书房服务器（Node.js 零外部依赖）
 *
 * 监听 127.0.0.1:8766，可配合 Cloudflare Tunnel 绑定自己的二级域名供手机公网访问
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const { URL } = require('url');

const cfg = require('./lib/config');
const auth = require('./lib/auth');
const engine = require('./lib/engine');

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.epub': 'application/epub+zip',
    '.txt': 'text/plain; charset=utf-8'
};

function sendJson(res, statusCode, obj) {
    if (res.writableEnded) return;
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': body.length,
        'Cache-Control': 'no-store'
    });
    res.end(body);
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on('data', (c) => {
            total += c.length;
            if (total > maxBytes) {
                reject(new Error('请求体过大'));
                req.destroy();
                return;
            }
            chunks.push(c);
        });
        req.on('end', () => {
            try {
                const raw = Buffer.concat(chunks).toString('utf8').trim();
                resolve(raw ? JSON.parse(raw) : {});
            } catch (e) {
                reject(new Error('JSON 格式错误'));
            }
        });
        req.on('error', reject);
    });
}

function readRawBody(req, maxBytes = 80 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let total = 0;
        req.on('data', (c) => {
            total += c.length;
            if (total > maxBytes) {
                reject(new Error('文件超过 80MB 上限'));
                req.destroy();
                return;
            }
            chunks.push(c);
        });
        req.on('end', () => resolve(Buffer.concat(chunks)));
        req.on('error', reject);
    });
}

function serveStaticFile(req, res, filePath, opts = {}) {
    if (!filePath || !fs.existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
    }
    let st;
    try {
        st = fs.statSync(filePath);
        if (!st.isFile()) {
            res.writeHead(404);
            res.end('Not Found');
            return;
        }
    } catch (e) {
        res.writeHead(404);
        res.end('Not Found');
        return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = opts.contentType || MIME_TYPES[ext] || 'application/octet-stream';
    const headers = {
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': opts.cacheControl || (ext === '.html' || ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=86400')
    };

    if (opts.downloadFileName) {
        const asciiFallback = opts.downloadFileName.replace(/[^\x20-\x7e]/g, '_') || 'book.epub';
        const utf8Encoded = encodeURIComponent(opts.downloadFileName).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
        headers['Content-Disposition'] = `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Encoded}`;
    }

    const range = req.headers.range;
    if (range) {
        const m = String(range).match(/^bytes=(\d*)-(\d*)$/);
        if (m) {
            const start = m[1] ? parseInt(m[1], 10) : 0;
            const end = m[2] ? Math.min(st.size - 1, parseInt(m[2], 10)) : (st.size - 1);
            if (start >= 0 && start <= end && end < st.size) {
                headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
                headers['Content-Length'] = (end - start + 1);
                res.writeHead(206, headers);
                fs.createReadStream(filePath, { start, end }).pipe(res);
                return;
            }
        }
    }

    headers['Content-Length'] = st.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') {
        res.end();
        return;
    }
    fs.createReadStream(filePath).pipe(res);
}

function resolveSafeStatic(rootDir, relUrlPath) {
    let decoded;
    try {
        decoded = decodeURIComponent(relUrlPath);
    } catch (e) {
        return null;
    }
    const clean = decoded.replace(/^\/+/, '');
    if (!clean || clean.includes('\0')) return null;
    const full = path.resolve(rootDir, clean);
    if (!cfg.isPathInside(rootDir, full) && full !== path.resolve(rootDir)) return null;
    return full;
}

async function handleApi(req, res, urlObj) {
    const p = urlObj.pathname;
    const method = req.method;

    // ── 免鉴权端点（仅登录态查验 / 登录 / 登出）────────────────────────────
    if (p === '/api/auth/status' && method === 'GET') {
        const st = auth.verifySession(req, res);
        return sendJson(res, 200, { authenticated: st.authenticated, hostname: cfg.PUBLIC_HOSTNAME });
    }
    if (p === '/api/auth/login' && method === 'POST') {
        const body = await readJsonBody(req, 16 * 1024);
        const r = auth.loginWithPin(req, res, body.pin);
        return sendJson(res, r.ok ? 200 : (r.status || 401), r);
    }
    if (p === '/api/auth/logout' && method === 'POST') {
        auth.logoutSession(req, res);
        return sendJson(res, 200, { ok: true });
    }

    // ── 以下所有业务 API 严格要求已登录 ──────────────────────────────────────
    const sess = auth.verifySession(req, res);
    if (!sess.authenticated) {
        return sendJson(res, 401, { ok: false, needAuth: true, error: '请先输入 PIN 登录' });
    }

    // ── SSE 实时事件流（任务进度 + 代理/Z-Lib/书库状态）─────────────────────
    if (p === '/api/events' && method === 'GET') {
        res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache, no-transform',
            'Connection': 'keep-alive',
            'X-Accel-Buffering': 'no'
        });
        res.write(`event: hello\ndata: ${JSON.stringify({ ok: true, time: Date.now() })}\n\n`);
        engine.sseClients.add(res);
        const hb = setInterval(() => {
            try {
                if (res.writableEnded || res.destroyed) { clearInterval(hb); engine.sseClients.delete(res); return; }
                res.write(': ping\n\n');
            } catch (e) {
                clearInterval(hb);
                engine.sseClients.delete(res);
            }
        }, 15000);
        req.on('close', () => {
            clearInterval(hb);
            engine.sseClients.delete(res);
        });
        return;
    }

    // ── 系统概览 ─────────────────────────────────────────────────────────────
    if (p === '/api/bootstrap' && method === 'GET') {
        const [zlibStatus, books] = await Promise.all([
            engine.zlibManager.getStatus({ force: false }).catch(() => ({ installed: false, loggedIn: false })),
            engine.scanLibrary().catch(() => [])
        ]);
        return sendJson(res, 200, {
            ok: true,
            proxy: engine.proxyManager.getStatus(),
            zlib: zlibStatus,
            transfer: engine.getTransferStatus(),
            cloudDrives: cfg.detectCloudDrives().map((d) => ({ id: d.id, name: d.name })),
            tasks: engine.listTasks(),
            books
        });
    }

    // ── 代理节点控制 ─────────────────────────────────────────────────────────
    if (p === '/api/proxy/status' && method === 'GET') {
        return sendJson(res, 200, { ok: true, status: engine.proxyManager.getStatus() });
    }
    if (p === '/api/proxy/toggle' && method === 'POST') {
        const body = await readJsonBody(req, 16 * 1024);
        const st = await engine.proxyManager.setEnabled(Boolean(body.enabled), 'web-toggle');
        return sendJson(res, 200, { ok: true, status: st });
    }
    if (p === '/api/proxy/retest' && method === 'POST') {
        const st = await engine.proxyManager.retestNodes();
        return sendJson(res, 200, { ok: true, status: st });
    }

    // ── Z-Library 登录、测速、配额与精校源 Pro Max 检索/下载 ──────────────────
    if (p === '/api/zlib/status' && method === 'GET') {
        const force = urlObj.searchParams.get('force') === '1';
        const st = await engine.zlibManager.getStatus({ force });
        return sendJson(res, 200, st);
    }
    if (p === '/api/zlib/doctor' && method === 'POST') {
        const r = await engine.zlibManager.doctor();
        return sendJson(res, 200, r);
    }
    if (p === '/api/zlib/login' && method === 'POST') {
        const body = await readJsonBody(req, 512 * 1024);
        let tempCookiePath = '';
        try {
            if (body.cookieText && String(body.cookieText).trim()) {
                tempCookiePath = path.join(cfg.WORK_DIR, `tmp_zc_${Date.now()}.txt`);
                fs.writeFileSync(tempCookiePath, String(body.cookieText), 'utf8');
            }
            const r = await engine.zlibManager.login({
                email: body.email,
                password: body.password,
                domain: body.domain,
                cookiesPath: tempCookiePath || ''
            });
            return sendJson(res, 200, r);
        } finally {
            if (tempCookiePath) {
                try { fs.unlinkSync(tempCookiePath); } catch (e) {}
            }
        }
    }
    if (p === '/api/zlib/logout' && method === 'POST') {
        const r = await engine.zlibManager.logout();
        return sendJson(res, 200, r);
    }
    if (p === '/api/zlib/search-top' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const r = await engine.zlibManager.searchTopQuality(body.query || '', { limit: 2, forceStatus: Boolean(body.forceStatus) });
        return sendJson(res, 200, r);
    }
    if (p === '/api/zlib/download' && method === 'POST') {
        const body = await readJsonBody(req, 64 * 1024);
        if (!body.book || !body.book.id) return sendJson(res, 400, { ok: false, error: '缺少书籍参数' });
        const task = engine.startZlibDownloadTask({
            book: body.book,
            queryTitle: body.queryTitle || '',
            queryAuthor: body.queryAuthor || '',
            autoBuild: body.autoBuild !== false
        });
        return sendJson(res, 200, { ok: true, task });
    }

    // ── 网文与轻小说下载 ─────────────────────────────────────────────────────
    if (p === '/api/novel/download' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        if (!body.query || !String(body.query).trim()) return sendJson(res, 400, { ok: false, error: '书名不能为空' });
        const task = engine.startNovelDownloadTask({
            query: body.query,
            mode: body.mode === 'jx' ? 'jx' : 'ordinary',
            autoBuild: body.autoBuild !== false
        });
        return sendJson(res, 200, { ok: true, task });
    }
    if (p === '/api/linovelib/info' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const r = await engine.queryLinovelibInfo(body.query || '');
        return sendJson(res, 200, r);
    }
    if (p === '/api/linovelib/download' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        if (!body.novelId) return sendJson(res, 400, { ok: false, error: '缺少轻小说书号' });
        const task = engine.startLinovelibGetTask({ novelId: body.novelId, vols: body.vols, title: body.title });
        return sendJson(res, 200, { ok: true, task });
    }
    if (p === '/api/recommend' && method === 'GET') {
        const mode = urlObj.searchParams.get('mode') || 'all';
        const sort = urlObj.searchParams.get('sort') || 'monthvisit';
        const page = parseInt(urlObj.searchParams.get('page') || '1', 10) || 1;
        const r = await engine.fetchRecommendations({ mode, sort, page, count: 14 });
        return sendJson(res, 200, r);
    }

    // ── 任务列表与取消 ───────────────────────────────────────────────────────
    if (p === '/api/tasks' && method === 'GET') {
        return sendJson(res, 200, { ok: true, tasks: engine.listTasks() });
    }
    if (p === '/api/tasks/cancel' && method === 'POST') {
        const body = await readJsonBody(req, 16 * 1024);
        return sendJson(res, 200, engine.cancelTask(body.taskId));
    }

    // ── 制作台：上传 TXT / 查看草稿 / 分章 / 搜封面 / 生成 EPUB ───────────────
    if (p === '/api/studio/upload-txt' && method === 'POST') {
        const rawName = decodeURIComponent(String(req.headers['x-file-name'] || 'book.txt'));
        const buf = await readRawBody(req, 80 * 1024 * 1024);
        if (!buf.length) return sendJson(res, 400, { ok: false, error: '上传文件为空' });
        const draft = engine.createDraftFromUploadedTxt(rawName, buf);
        const pv = await engine.previewTxtChapters(draft.txtPath, 40);
        if (pv.ok) draft.chapters = pv.chapters;
        return sendJson(res, 200, {
            ok: true,
            draft: {
                id: draft.id,
                fileName: draft.fileName,
                sizeBytes: draft.sizeBytes,
                title: draft.title,
                author: draft.author,
                chapters: draft.chapters,
                coverDataUri: draft.coverDataUri
            }
        });
    }
    if (p.startsWith('/api/studio/draft/') && method === 'GET') {
        const id = p.slice('/api/studio/draft/'.length);
        const d = engine.getDraft(id);
        if (!d) return sendJson(res, 404, { ok: false, error: '草稿已过期或不存在' });
        return sendJson(res, 200, {
            ok: true,
            draft: {
                id: d.id,
                fileName: d.fileName,
                sizeBytes: d.sizeBytes,
                title: d.title,
                author: d.author,
                chapters: d.chapters,
                coverDataUri: d.coverDataUri
            }
        });
    }
    if (p === '/api/studio/resplit' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const d = engine.getDraft(body.draftId);
        if (!d || !fs.existsSync(d.txtPath)) return sendJson(res, 404, { ok: false, error: '请先上传或加载 TXT 文件' });
        const pv = await engine.previewTxtChapters(d.txtPath, parseInt(body.maxTitleLength, 10) || 40);
        if (pv.ok) d.chapters = pv.chapters;
        return sendJson(res, 200, pv);
    }
    if (p === '/api/studio/meta-lookup' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const r = await engine.lookupMetaAndCover(body.title || '', body.author || '');
        return sendJson(res, 200, r);
    }
    if (p === '/api/studio/generate' && method === 'POST') {
        const body = await readJsonBody(req, 15 * 1024 * 1024);
        const d = engine.getDraft(body.draftId);
        if (!d || !fs.existsSync(d.txtPath)) return sendJson(res, 404, { ok: false, error: 'TXT 源文件已失效，请重新上传' });
        const built = await engine.buildEpubFromTxt({
            txtPath: d.txtPath,
            title: body.title || d.title,
            author: body.author || d.author || '未知作者',
            chapterMarkers: Array.isArray(body.chapters) ? body.chapters : d.chapters,
            coverDataUri: body.coverDataUri !== undefined ? body.coverDataUri : d.coverDataUri
        });
        return sendJson(res, built.ok ? 200 : 500, built);
    }

    // ── 书库管理 & iPhone 图书直下 & 云盘同步 ─────────────────────────────────
    if (p === '/api/library/list' && method === 'GET') {
        const books = await engine.scanLibrary();
        return sendJson(res, 200, { ok: true, books });
    }
    if (p.startsWith('/api/library/cover/') && (method === 'GET' || method === 'HEAD')) {
        const id = p.slice('/api/library/cover/'.length);
        const cov = await engine.getBookCoverPath(id);
        if (!cov) {
            res.writeHead(404);
            res.end();
            return;
        }
        return serveStaticFile(req, res, cov, { cacheControl: 'public, max-age=604800' });
    }
    if (p.startsWith('/api/library/download/') && (method === 'GET' || method === 'HEAD')) {
        const id = p.slice('/api/library/download/'.length);
        let rec = engine.getBookRecord(id);
        if (!rec) { await engine.scanLibrary(); rec = engine.getBookRecord(id); }
        if (!rec || !fs.existsSync(rec.path)) return sendJson(res, 404, { ok: false, error: '书籍不存在' });
        const inline = urlObj.searchParams.get('inline') === '1';
        return serveStaticFile(req, res, rec.path, {
            contentType: 'application/epub+zip',
            cacheControl: 'no-cache',
            downloadFileName: inline ? '' : rec.file
        });
    }
    if (p === '/api/library/update' && method === 'POST') {
        const body = await readJsonBody(req, 64 * 1024);
        const r = await engine.updateBookMeta(body.id, body);
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/library/delete' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
        const r = await engine.deleteBooks(ids);
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/library/cloud-sync' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
        const r = engine.syncBooksToCloud(ids, body.providerId || 'auto');
        return sendJson(res, r.ok ? 200 : 400, r);
    }

    // ── 传输核心通道（本地分享下载 / Kindle 授权与传书 / WiFi 传输 / 上传本地 EPUB）──
    if (p === '/api/transfer/status' && method === 'GET') {
        return sendJson(res, 200, Object.assign({ ok: true }, engine.getTransferStatus()));
    }
    if (p === '/api/kindle/status' && method === 'GET') {
        if (urlObj.searchParams.get('probe') === '1') {
            const r = await engine.probeKindleStatus();
            return sendJson(res, 200, r);
        }
        return sendJson(res, 200, Object.assign({ ok: true }, engine.getTransferStatus()));
    }
    if (p === '/api/kindle/auth-remote/start' && method === 'POST') {
        const r = await engine.startKindleRemoteAuth();
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/kindle/auth-remote/frame' && method === 'GET') {
        const f = engine.getKindleRemoteFrame();
        const focusedType = (f.focused && f.focused.isInput) ? String(f.focused.type || 'text').replace(/[^a-z0-9_-]/gi, '') : 'none';
        const headers = {
            'Cache-Control': 'no-store',
            'X-Auth-State': String(f.state || 'closed'),
            'X-Frame-Seq': String(f.seq || 0),
            'X-View-Width': String(f.width || 390),
            'X-View-Height': String(f.height || 580),
            'X-Focused-Type': focusedType
        };
        if (f.frame && Buffer.isBuffer(f.frame) && f.frame.length > 0 && f.state === 'active') {
            headers['Content-Type'] = 'image/jpeg';
            headers['Content-Length'] = f.frame.length;
            res.writeHead(200, headers);
            res.end(f.frame);
            return;
        }
        res.writeHead(204, headers);
        res.end();
        return;
    }
    if (p === '/api/kindle/auth-remote/input' && method === 'POST') {
        const body = await readJsonBody(req, 16 * 1024);
        const r = await engine.sendKindleRemoteInput(body);
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/kindle/auth-remote/confirm' && method === 'POST') {
        const r = await engine.confirmKindleRemoteAuth();
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/kindle/auth-remote/stop' && method === 'POST') {
        const r = engine.stopKindleRemoteAuth();
        return sendJson(res, 200, r);
    }
    if (p === '/api/kindle/auth-cookies' && method === 'POST') {
        const body = await readJsonBody(req, 512 * 1024);
        const r = await engine.importKindleCookiesAuth(body.cookieText || '');
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/kindle/logout' && method === 'POST') {
        const r = engine.clearKindleAuthSession();
        return sendJson(res, 200, r);
    }
    if (p === '/api/transfer/kindle' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
        const r = engine.startKindleUploadTask({ bookIds: ids });
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/transfer/wifi' && method === 'POST') {
        const body = await readJsonBody(req, 32 * 1024);
        const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
        const r = engine.startWifiUploadTask({ bookIds: ids, url: body.url || '' });
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/transfer/upload-epub' && method === 'POST') {
        const rawName = decodeURIComponent(String(req.headers['x-file-name'] || 'book.epub'));
        const buf = await readRawBody(req, 80 * 1024 * 1024);
        if (!buf.length) return sendJson(res, 400, { ok: false, error: '上传文件为空' });
        const r = await engine.saveUploadedEpub(rawName, buf);
        return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/transfer/clear' && method === 'POST') {
        const r = await engine.clearReadyBooks();
        return sendJson(res, 200, r);
    }

    return sendJson(res, 404, { ok: false, error: 'API 不存在' });
}

const server = http.createServer(async (req, res) => {
    try {
        const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
        const p = urlObj.pathname;

        // 免鉴权健康探活（仅返回 ok，不泄露任何信息）
        if (p === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
            return sendJson(res, 200, { ok: true, service: 'easypub_web' });
        }

        if (p.startsWith('/api/')) {
            await handleApi(req, res, urlObj);
            return;
        }

        // 共享静态资源映射（复用于 EasyPub-New，零文件复制）
        if (p.startsWith('/shared/assets/')) {
            const full = resolveSafeStatic(path.join(cfg.EASYPUB_DIR, 'assets'), p.slice('/shared/assets/'.length));
            return serveStaticFile(req, res, full, { cacheControl: 'public, max-age=604800' });
        }
        if (p.startsWith('/shared/typefaces/')) {
            const full = resolveSafeStatic(path.join(cfg.EASYPUB_DIR, 'typefaces'), p.slice('/shared/typefaces/'.length));
            return serveStaticFile(req, res, full, { cacheControl: 'public, max-age=604800' });
        }
        if (p.startsWith('/shared/foliate/')) {
            const full = resolveSafeStatic(path.join(cfg.EASYPUB_DIR, 'node_modules', 'foliate-js'), p.slice('/shared/foliate/'.length));
            return serveStaticFile(req, res, full, { cacheControl: 'public, max-age=604800' });
        }

        // iOS Safari 根目录自动探测 apple-touch-icon 兜底
        if (p === '/apple-touch-icon.png' || p === '/apple-touch-icon-precomposed.png') {
            return serveStaticFile(req, res, path.join(cfg.PUBLIC_DIR, 'icons', 'apple-touch-icon.png'), { cacheControl: 'no-cache' });
        }
        if (p === '/favicon.ico') {
            return serveStaticFile(req, res, path.join(cfg.PUBLIC_DIR, 'icons', 'favicon-32.png'), { cacheControl: 'no-cache' });
        }

        // PWA 前端静态文件
        const rel = (p === '/' || p === '') ? 'index.html' : p;
        const full = resolveSafeStatic(cfg.PUBLIC_DIR, rel);
        return serveStaticFile(req, res, full);
    } catch (err) {
        console.error('[easypub_web] request error:', err);
        if (!res.headersSent) {
            sendJson(res, 500, { ok: false, error: err.message || '服务器内部错误' });
        }
    }
});

// 初始化 auth.json（若通过 CLI --init-pin 传入则设密并继续）
const initPinArg = process.argv.find((a) => a.startsWith('--init-pin='));
if (initPinArg) {
    auth.setPin(initPinArg.slice('--init-pin='.length));
    console.log('[easypub_web] PIN updated safely.');
    process.exit(0);
}
auth.ensureAuthInitialized();

const { execFileSync } = require('child_process');
const PID_FILE = path.join(cfg.DATA_DIR, 'server.pid');

function writePidFile() {
    try { fs.writeFileSync(PID_FILE, String(process.pid), 'utf8'); } catch (e) {}
}

function tryTakeoverOldInstance() {
    try {
        if (!fs.existsSync(PID_FILE)) return false;
        const oldPid = parseInt(fs.readFileSync(PID_FILE, 'utf8').trim(), 10);
        if (!oldPid || oldPid === process.pid) return false;
        execFileSync('powershell.exe', [
            '-NoProfile', '-Command',
            `Get-CimInstance Win32_Process -Filter "ProcessId=${oldPid}" | Where-Object { $_.CommandLine -like '*web-server*server.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`
        ], { windowsHide: true, timeout: 5000 });
        return true;
    } catch (e) {
        return false;
    }
}

let retriedBind = false;
server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE' && !retriedBind) {
        retriedBind = true;
        if (tryTakeoverOldInstance()) {
            setTimeout(() => server.listen(cfg.PORT, cfg.HOST), 500);
            return;
        }
    }
    console.error('[easypub_web] server error:', err);
    process.exit(1);
});

server.on('listening', () => {
    writePidFile();
    console.log(`[easypub_web] listening on http://${cfg.HOST}:${cfg.PORT} (public: ${cfg.PUBLIC_HOSTNAME})`);
});

server.listen(cfg.PORT, cfg.HOST);

process.on('SIGINT', () => { engine.shutdown(); process.exit(0); });
process.on('SIGTERM', () => { engine.shutdown(); process.exit(0); });
