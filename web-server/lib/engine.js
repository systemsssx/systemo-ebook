'use strict';

/**
 * engine.js — 100% 复用 EasyPub 核心引擎的无头服务封装与后台任务中心
 *
 * 复用模块（直接引用 EasyPub 核心目录（自动探测同级 core/ 或上级源码目录），零重复维护）：
 *  - zlib_manager.js（精校源 Pro Max + Top 2 优选算法 + 配额/登录）
 *  - proxy_manager.js（内置 Mihomo 节点代理）
 *  - epub_to_txt.py（五阶段抗异构 EPUB 拆解重构 TXT + 精确分章 + 原书封面）
 *  - epub_generator.py（分章预览 + 按用户专属金色左对齐/满宽金线样式生成 EPUB）
 *  - encoding_converter.py / image_enhancer.py / meta_lookup.py / rank_pool.py
 *  - novel_dl.py / linovelib.py / library_scan.py
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');

const cfg = require('./config');
const kindleUpload = require('./kindle_upload');
const { createProxyManager } = require(path.join(cfg.EASYPUB_DIR, 'proxy_manager.js'));
const { createZlibManager } = require(path.join(cfg.EASYPUB_DIR, 'zlib_manager.js'));

const TASKS_SNAPSHOT = path.join(cfg.DATA_DIR, 'tasks.json');
const DRAFTS_DIR = path.join(cfg.WORK_DIR, 'drafts');
const LN_COOKIE_FILE = path.join(process.env.APPDATA || cfg.DATA_DIR, 'easypub-new', 'linovelib-cookies.txt');
const LN_WORK_DIR = path.join(cfg.WORK_DIR, 'linovelib-tmp');

fs.mkdirSync(DRAFTS_DIR, { recursive: true });
fs.mkdirSync(LN_WORK_DIR, { recursive: true });

// ── SSE 事件总线与任务持久化 ──────────────────────────────────────────────────
const sseClients = new Set();
const tasks = new Map();       // taskId -> taskObj
const taskChildren = new Map(); // taskId -> ChildProcess
const drafts = new Map();      // draftId -> draftObj
const bookIndex = new Map();   // bookId -> { id, path, file, title, author, ... }

function broadcastEvent(eventName, data) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of Array.from(sseClients)) {
        try {
            if (res.writableEnded || res.destroyed) {
                sseClients.delete(res);
                continue;
            }
            res.write(payload);
        } catch (e) {
            sseClients.delete(res);
        }
    }
}

function persistTasks() {
    try {
        const list = Array.from(tasks.values())
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, 30);
        const tmp = TASKS_SNAPSHOT + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
        fs.renameSync(tmp, TASKS_SNAPSHOT);
    } catch (e) {}
}

function loadPreviousTasks() {
    try {
        if (!fs.existsSync(TASKS_SNAPSHOT)) return;
        const arr = JSON.parse(fs.readFileSync(TASKS_SNAPSHOT, 'utf8'));
        if (!Array.isArray(arr)) return;
        for (const t of arr.slice(0, 20)) {
            if (!t || !t.id) continue;
            if (t.status === 'running') {
                t.status = 'error';
                t.error = '服务重启导致任务中断，请重新发起';
            }
            tasks.set(t.id, t);
        }
    } catch (e) {}
}

loadPreviousTasks();

function createTask(kind, title) {
    const id = 't_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
    const task = {
        id,
        kind,
        title: String(title || '未命名任务'),
        status: 'running',
        percent: 2,
        stepText: '准备中…',
        logs: [],
        result: null,
        error: '',
        createdAt: Date.now(),
        updatedAt: Date.now()
    };
    tasks.set(id, task);
    // 控制内存任务数上限 30 条
    if (tasks.size > 35) {
        const oldest = Array.from(tasks.values()).sort((a, b) => a.createdAt - b.createdAt);
        for (const old of oldest.slice(0, tasks.size - 30)) {
            if (old.status !== 'running') tasks.delete(old.id);
        }
    }
    persistTasks();
    broadcastEvent('task', task);
    return task;
}

function updateTask(id, patch = {}, logLine = '') {
    const t = tasks.get(id);
    if (!t) return null;
    Object.assign(t, patch, { updatedAt: Date.now() });
    if (logLine) {
        t.logs.push(String(logLine).slice(0, 240));
        if (t.logs.length > 60) t.logs = t.logs.slice(-60);
    }
    broadcastEvent('task', t);
    if (t.status !== 'running') persistTasks();
    return t;
}

function listTasks() {
    return Array.from(tasks.values()).sort((a, b) => b.createdAt - a.createdAt).slice(0, 25);
}

function cancelTask(taskId) {
    const t = tasks.get(taskId);
    if (!t || t.status !== 'running') return { ok: false, error: '任务不在运行中' };
    const ch = taskChildren.get(taskId);
    if (ch) {
        try { ch.kill(); } catch (e) {}
        taskChildren.delete(taskId);
    }
    if (t.kind === 'zlib-download') {
        try { zlibManager.cancelDownload(); } catch (e) {}
    }
    updateTask(taskId, { status: 'cancelled', stepText: '已取消', error: '用户手动取消' }, '已取消任务');
    return { ok: true };
}

// ── 复用 proxyManager 与 zlibManager ─────────────────────────────────────────
const proxyManager = createProxyManager({
    app: null,
    baseDir: cfg.EASYPUB_DIR,
    userDataDir: path.join(cfg.DATA_DIR, 'proxy-data'),
    onStateChange: (st) => {
        broadcastEvent('proxy', st);
    }
});

const zlibManager = createZlibManager({
    app: null,
    baseDir: cfg.EASYPUB_DIR,
    proxyManager,
    onStateChange: (st) => {
        broadcastEvent('zlib', st);
    }
});

// 后台预热内置代理内核（与桌面版保持一致：默认关闭 OFF，就绪随时一键开）
proxyManager.init().catch((e) => console.warn('[easypub_web] proxy init:', e && e.message));

function buildPythonEnv(extra = {}) {
    const env = Object.assign({}, process.env, {
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
        NOVELMETA_HOME: cfg.EASYPUB_DIR,
        LINOVELIB_WORK_DIR: LN_WORK_DIR
    });
    delete env.HTTP_PROXY;
    delete env.HTTPS_PROXY;
    delete env.http_proxy;
    delete env.https_proxy;
    delete env.ALL_PROXY;
    delete env.all_proxy;

    const pUrl = proxyManager.getProxyUrl();
    env.EASYPUB_PROXY = pUrl || 'DIRECT';
    const ctl = proxyManager.getControlBridgeUrl();
    if (ctl) env.EASYPUB_PROXY_CTL = ctl;
    const tok = proxyManager.getBridgeToken();
    if (tok) env.EASYPUB_PROXY_TOKEN = tok;

    return Object.assign(env, extra || {});
}

function runPythonJson(scriptName, args = [], opts = {}) {
    const script = cfg.getScript(scriptName);
    if (!fs.existsSync(script)) {
        return Promise.resolve({ ok: false, error: `缺少脚本: ${scriptName}` });
    }
    return new Promise((resolve) => {
        const child = execFile(cfg.PYTHON_PATH, ['-X', 'utf8', script, ...args], {
            cwd: cfg.EASYPUB_DIR,
            env: buildPythonEnv(opts.env),
            encoding: 'utf8',
            maxBuffer: 1024 * 1024 * 50,
            timeout: opts.timeoutMs || 10 * 60 * 1000,
            windowsHide: true
        }, (err, stdout, stderr) => {
            if (opts.taskId && taskChildren.get(opts.taskId) === child) {
                taskChildren.delete(opts.taskId);
            }
            let parsed = null;
            const lines = String(stdout || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
            for (let i = lines.length - 1; i >= 0; i--) {
                if (lines[i].startsWith('@@RESULT ')) {
                    try { parsed = JSON.parse(lines[i].slice(9)); break; } catch (e) {}
                }
                if (lines[i].startsWith('@@RANK ')) {
                    try { parsed = JSON.parse(lines[i].slice(7)); break; } catch (e) {}
                }
                if (lines[i].startsWith('{') || lines[i].startsWith('[')) {
                    try { parsed = JSON.parse(lines[i]); break; } catch (e) {}
                }
            }
            if (parsed !== null) {
                resolve({ ok: !err || parsed.success === true || parsed.ok === true, data: parsed, stdout, stderr });
                return;
            }
            resolve({
                ok: false,
                error: String(stderr || (err && err.message) || '脚本执行失败').trim().slice(0, 260),
                stdout,
                stderr
            });
        });

        if (opts.taskId) taskChildren.set(opts.taskId, child);
        if (opts.stdinData !== undefined && child.stdin) {
            child.stdin.write(typeof opts.stdinData === 'string' ? opts.stdinData : JSON.stringify(opts.stdinData));
            child.stdin.end();
        }
    });
}

function readImageAsDataUri(imgPath) {
    try {
        if (!imgPath || !fs.existsSync(imgPath)) return '';
        const ext = path.extname(imgPath).toLowerCase();
        const mime = ext === '.png' ? 'image/png'
            : ext === '.webp' ? 'image/webp'
            : ext === '.gif' ? 'image/gif'
            : 'image/jpeg';
        const buf = fs.readFileSync(imgPath);
        if (!buf || buf.length < 256) return '';
        return `data:${mime};base64,${buf.toString('base64')}`;
    } catch (e) {
        return '';
    }
}

function writeDataUriToFile(dataUri, destBase) {
    const m = String(dataUri || '').match(/^data:image\/(png|jpe?g|webp|gif);base64,(.+)$/i);
    if (!m) return '';
    const ext = m[1].toLowerCase().replace('jpeg', 'jpg');
    const out = `${destBase}.${ext}`;
    fs.writeFileSync(out, Buffer.from(m[2], 'base64'));
    return out;
}

async function enhanceCoverIfPossible(coverPath) {
    if (!coverPath || !fs.existsSync(coverPath)) return coverPath;
    const enhScript = cfg.getScript('image_enhancer.py');
    if (!fs.existsSync(enhScript)) return coverPath;
    try {
        const res = await runPythonJson('image_enhancer.py', [coverPath], { timeoutMs: 45000 });
        if (res.ok && res.data && res.data.output_path && fs.existsSync(res.data.output_path)) {
            return res.data.output_path;
        }
    } catch (e) {}
    return coverPath;
}

async function convertEncodingUtf8(txtPath, outPath) {
    const res = await runPythonJson('encoding_converter.py', [], {
        stdinData: { input_path: txtPath, output_path: outPath || null },
        timeoutMs: 60000
    });
    if (res.ok && res.data && res.data.output_path && fs.existsSync(res.data.output_path)) {
        return res.data.output_path;
    }
    return txtPath;
}

async function previewTxtChapters(txtPath, maxTitleLength = 40) {
    const res = await runPythonJson('epub_generator.py', [], {
        stdinData: {
            txt_path: txtPath,
            max_title_length: maxTitleLength,
            use_ai_filter: false,
            preview_only: true,
            generate_epub: false
        },
        timeoutMs: 90000
    });
    if (res.ok && res.data && res.data.success) {
        const chs = Array.isArray(res.data.chapters) ? res.data.chapters : [];
        return {
            ok: true,
            chapters: chs.map((c, idx) => ({
                id: idx + 1,
                title: String(c.title || `第 ${idx + 1} 章`),
                line: c.line || 1,
                active: true
            }))
        };
    }
    return { ok: false, error: (res.data && res.data.error) || res.error || '分章失败', chapters: [] };
}

async function lookupMetaAndCover(title, author = '') {
    const args = ['--title', String(title || '').trim(), '--want', 'author+cover'];
    if (author && String(author).trim()) args.push('--author', String(author).trim());
    const res = await runPythonJson('meta_lookup.py', args, { timeoutMs: 40000 });
    if (res.ok && res.data) {
        return res.data;
    }
    return { ok: false, error: res.error || '未找到作者与封面' };
}

async function buildEpubFromTxt({ txtPath, title, author, chapterMarkers, coverPath, coverDataUri, taskId }) {
    const workTmp = path.join(os.tmpdir(), 'epweb-build-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex'));
    fs.mkdirSync(workTmp, { recursive: true });
    try {
        const safeTitle = cfg.sanitizeFileName(title, '未命名');
        const outEpub = path.join(cfg.LIBRARY_DIR, `${safeTitle}.epub`);
        const utf8Txt = await convertEncodingUtf8(txtPath, path.join(workTmp, `${safeTitle}.txt`));

        let finalCover = '';
        if (coverPath && fs.existsSync(coverPath)) {
            finalCover = coverPath;
        } else if (coverDataUri) {
            finalCover = writeDataUriToFile(coverDataUri, path.join(workTmp, 'cover'));
        }
        if (finalCover) {
            finalCover = await enhanceCoverIfPossible(finalCover);
        }

        let markers = Array.isArray(chapterMarkers)
            ? chapterMarkers.filter((m) => m && m.active !== false).map((m) => ({ title: String(m.title || ''), line: Number(m.line) || 1 }))
            : [];

        if (markers.length === 0) {
            const pv = await previewTxtChapters(utf8Txt, 40);
            if (pv.ok && pv.chapters.length > 0) {
                markers = pv.chapters.map((c) => ({ title: c.title, line: c.line }));
            }
        }

        const res = await runPythonJson('epub_generator.py', [], {
            taskId,
            stdinData: {
                title: String(title || safeTitle).trim(),
                author: String(author || '未知作者').trim(),
                txt_path: utf8Txt,
                output_path: outEpub,
                cover_path: finalCover || null,
                chapter_markers: markers,
                max_title_length: 40,
                use_ai_filter: false,
                generate_epub: true
            },
            timeoutMs: 10 * 60 * 1000
        });

        if (!res.ok || !res.data || !res.data.success || !fs.existsSync(outEpub)) {
            return { ok: false, error: (res.data && res.data.error) || res.error || 'EPUB 生成失败' };
        }

        const books = await scanLibrary();
        const expectedId = makeBookId(outEpub);
        const found = books.find((b) => b.id === expectedId)
            || books.find((b) => String(b.file || '').toLowerCase() === path.basename(outEpub).toLowerCase());
        broadcastEvent('library', { count: books.length });
        return {
            ok: true,
            outputPath: outEpub,
            bookId: found ? found.id : expectedId,
            fileName: path.basename(outEpub),
            chapterCount: res.data.chapter_count || markers.length
        };
    } finally {
        try { fs.rmSync(workTmp, { recursive: true, force: true }); } catch (e) {}
    }
}

// ── 书库扫描 / 详情 / 封面 / 元数据修改 / 删除 / 云盘同步 ─────────────────────
function makeBookId(fullPath) {
    return crypto.createHash('sha1').update(path.resolve(fullPath).toLowerCase()).digest('hex').slice(0, 14);
}

async function scanLibrary() {
    // 扫描专属持久化书库 data/library（绝不因桌面版打包清数据被误删）
    const res = await runPythonJson('library_scan.py', [], {
        stdinData: { action: 'scan', dir: cfg.LIBRARY_DIR, cache_dir: cfg.COVER_CACHE_DIR },
        timeoutMs: 30000
    });
    const rawItems = (res.ok && res.data && Array.isArray(res.data.books)) ? res.data.books : [];
    const books = [];
    bookIndex.clear();
    for (const b of rawItems) {
        if (!b || !b.path || !fs.existsSync(b.path)) continue;
        const id = makeBookId(b.path);
        const item = {
            id,
            file: b.file || path.basename(b.path),
            path: b.path,
            title: b.title || path.basename(b.path, '.epub'),
            author: b.author || '',
            description: b.description || '',
            size: Number(b.size) || 0,
            mtime: Number(b.mtime) || 0,
            chapters: Number(b.chapters) || 0,
            hasCover: Boolean(b.cover || b.has_cover),
            coverFile: b.cover || ''
        };
        bookIndex.set(id, item);
        books.push({
            id: item.id,
            file: item.file,
            title: item.title,
            author: item.author,
            description: item.description,
            size: item.size,
            mtime: item.mtime,
            chapters: item.chapters,
            hasCover: item.hasCover
        });
    }
    books.sort((a, b) => (b.mtime || 0) - (a.mtime || 0));
    return books;
}

function getBookRecord(bookId) {
    return bookIndex.get(String(bookId || '')) || null;
}

async function getBookCoverPath(bookId) {
    let rec = getBookRecord(bookId);
    if (!rec) {
        await scanLibrary();
        rec = getBookRecord(bookId);
    }
    if (!rec) return '';
    if (rec.coverFile && fs.existsSync(rec.coverFile)) return rec.coverFile;
    const res = await runPythonJson('library_scan.py', [], {
        stdinData: { action: 'cover', path: rec.path, cache_dir: cfg.COVER_CACHE_DIR },
        timeoutMs: 15000
    });
    if (res.ok && res.data && res.data.cover && fs.existsSync(res.data.cover)) {
        rec.coverFile = res.data.cover;
        return res.data.cover;
    }
    return '';
}

async function updateBookMeta(bookId, patch = {}) {
    const rec = getBookRecord(bookId);
    if (!rec || !cfg.isPathInside(cfg.LIBRARY_DIR, rec.path)) {
        return { ok: false, error: '书籍不存在' };
    }
    const res = await runPythonJson('library_scan.py', [], {
        stdinData: {
            action: 'update',
            path: rec.path,
            title: String(patch.title || rec.title).trim(),
            author: String(patch.author ?? rec.author).trim(),
            description: String(patch.description ?? rec.description).trim()
        },
        timeoutMs: 25000
    });
    await scanLibrary();
    broadcastEvent('library', { count: bookIndex.size });
    return { ok: Boolean(res.ok && res.data && res.data.ok !== false), error: (res.data && res.data.error) || res.error || '' };
}

async function deleteBooks(bookIds = []) {
    const paths = [];
    for (const id of bookIds) {
        const rec = getBookRecord(id);
        if (rec && cfg.isPathInside(cfg.LIBRARY_DIR, rec.path) && fs.existsSync(rec.path)) {
            paths.push(rec.path);
        }
    }
    if (!paths.length) return { ok: false, error: '未找到要删除的书籍' };
    for (const p of paths) {
        try { fs.unlinkSync(p); } catch (e) {}
    }
    await scanLibrary();
    broadcastEvent('library', { count: bookIndex.size });
    return { ok: true, deleted: paths.length };
}

function syncBooksToCloud(bookIds = [], providerId = 'auto') {
    const drives = cfg.detectCloudDrives();
    if (!drives.length) {
        return { ok: false, error: '电脑上未检测到 iCloud Drive / OneDrive / Google Drive 同步目录' };
    }
    const chosen = providerId && providerId !== 'auto'
        ? (drives.find((d) => d.id === providerId) || drives[0])
        : drives[0];
    fs.mkdirSync(chosen.targetDir, { recursive: true });
    let synced = 0;
    for (const id of bookIds) {
        const rec = getBookRecord(id);
        if (!rec || !fs.existsSync(rec.path)) continue;
        const dst = path.join(chosen.targetDir, path.basename(rec.path));
        const tmp = dst + '.tmp';
        fs.copyFileSync(rec.path, tmp);
        fs.renameSync(tmp, dst);
        synced++;
    }
    if (!synced) return { ok: false, error: '没有可同步的书籍' };
    return { ok: true, synced, providerName: chosen.name, targetDir: chosen.targetDir };
}

// ── 制作台草稿管理 ────────────────────────────────────────────────────────────
function saveDraft(draft) {
    const id = 'd_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
    const obj = Object.assign({ id, createdAt: Date.now() }, draft);
    drafts.set(id, obj);
    // 保留最近 12 份草稿，自动清理更早的草稿文件
    if (drafts.size > 12) {
        const oldList = Array.from(drafts.values()).sort((a, b) => a.createdAt - b.createdAt);
        for (const old of oldList.slice(0, drafts.size - 12)) {
            drafts.delete(old.id);
            if (old.workDir && cfg.isPathInside(DRAFTS_DIR, old.workDir)) {
                try { fs.rmSync(old.workDir, { recursive: true, force: true }); } catch (e) {}
            }
        }
    }
    return obj;
}

function getDraft(draftId) {
    return drafts.get(String(draftId || '')) || null;
}

function createDraftFromUploadedTxt(fileName, buffer) {
    const draftDir = path.join(DRAFTS_DIR, 'up_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'));
    fs.mkdirSync(draftDir, { recursive: true });
    const safeName = cfg.sanitizeFileName(path.basename(fileName, path.extname(fileName)), 'uploaded') + '.txt';
    const txtPath = path.join(draftDir, safeName);
    fs.writeFileSync(txtPath, buffer);
    const title = path.basename(safeName, '.txt');
    return saveDraft({
        workDir: draftDir,
        txtPath,
        fileName: safeName,
        sizeBytes: buffer.length,
        title,
        author: '',
        chapters: [],
        coverDataUri: '',
        fromZlib: false
    });
}

// ── 后台任务 1：精校源 Pro Max 下载 → 拆解重排 → 一步成书或进制作台 ─────────────
function startZlibDownloadTask({ book, queryTitle, queryAuthor, autoBuild = true }) {
    const displayTitle = String((book && book.primaryTitle) || queryTitle || (book && book.name) || '未命名').trim();
    const task = createTask('zlib-download', displayTitle);

    (async () => {
        const jobDir = path.join(DRAFTS_DIR, 'z_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'));
        fs.mkdirSync(jobDir, { recursive: true });
        try {
            updateTask(task.id, { percent: 8, stepText: '正在从精校源 Pro Max 下载…' }, `开始下载《${displayTitle}》`);
            const dl = await zlibManager.downloadBook(book.id, jobDir, (prog) => {
                if (tasks.get(task.id)?.status !== 'running') return;
                const pct = typeof prog.percent === 'number' ? Math.max(8, Math.min(55, Math.round(8 + prog.percent * 0.47))) : undefined;
                updateTask(task.id, pct !== undefined ? { percent: pct, stepText: `精校源下载中 ${prog.percent}%` } : {}, prog.text || '');
            }, book.hash || '');

            if (tasks.get(task.id)?.status !== 'running') return;
            if (!dl || !dl.ok || !dl.filePath) {
                updateTask(task.id, { status: 'error', error: (dl && dl.error) || 'Z-Library 下载失败', stepText: '下载失败' });
                return;
            }

            const ext = String(dl.ext || path.extname(dl.filePath).slice(1)).toLowerCase();
            const safeStem = cfg.sanitizeFileName(displayTitle, 'book');
            let cleanTxtPath = '';
            let presetChapters = [];
            let coverDataUri = '';
            let finalTitle = String(queryTitle || (book && book.primaryTitle) || displayTitle).trim();
            let finalAuthor = String(queryAuthor || (book && book.authorText) || '').trim();
            if (finalAuthor === '未知作者') finalAuthor = '';

            const UNPACKABLE_EBOOK_EXTS = new Set(['epub', 'azw3', 'mobi', 'kf8', 'azw']);
            if (UNPACKABLE_EBOOK_EXTS.has(ext)) {
                const extLabel = ext.toUpperCase();
                updateTask(task.id, { percent: 60, stepText: `正在拆解 ${extLabel} 并重排为纯净 TXT…` }, `运行统一电子书拆解引擎（${extLabel}）…`);
                const outTxt = path.join(jobDir, `${safeStem}.txt`);
                const covBase = path.join(jobDir, 'orig_cover');
                const unp = await runPythonJson('epub_to_txt.py', [dl.filePath, '--out-txt', outTxt, '--cover-out', covBase, '--json'], {
                    taskId: task.id,
                    timeoutMs: 120000
                });
                try { fs.unlinkSync(dl.filePath); } catch (e) {}

                if (!unp.ok || !unp.data || !unp.data.success || !fs.existsSync(outTxt)) {
                    updateTask(task.id, {
                        status: 'error',
                        error: (unp.data && unp.data.error) || unp.error || `${extLabel} 拆解重排失败`,
                        stepText: '拆解失败'
                    });
                    return;
                }
                cleanTxtPath = outTxt;
                presetChapters = (unp.data.chapters || []).map((c, idx) => ({
                    id: idx + 1,
                    title: String(c.title || `第 ${idx + 1} 节`),
                    line: c.line || 1,
                    active: true
                }));
                if (!finalAuthor && unp.data.author) finalAuthor = String(unp.data.author).trim();
                if (unp.data.cover_path && fs.existsSync(unp.data.cover_path)) {
                    coverDataUri = readImageAsDataUri(unp.data.cover_path);
                    try { fs.unlinkSync(unp.data.cover_path); } catch (e) {}
                }
                updateTask(task.id, {
                    percent: 72,
                    stepText: `${extLabel} 拆解完成（${presetChapters.length} 章）`
                }, `已从 ${extLabel} 提取 ${presetChapters.length} 章、${unp.data.total_chars || 0} 字${coverDataUri ? '、原书高清封面' : ''}`);
            } else if (ext === 'txt') {
                updateTask(task.id, { percent: 65, stepText: '正在统一精校 TXT 编码…' }, '原生精校 TXT 编码归一…');
                const targetTxt = path.join(jobDir, `${safeStem}.txt`);
                const convPath = await convertEncodingUtf8(dl.filePath, targetTxt);
                if (path.resolve(convPath).toLowerCase() !== path.resolve(dl.filePath).toLowerCase()) {
                    try { fs.unlinkSync(dl.filePath); } catch (e) {}
                }
                if (path.resolve(convPath).toLowerCase() !== path.resolve(targetTxt).toLowerCase() && fs.existsSync(convPath)) {
                    fs.renameSync(convPath, targetTxt);
                    cleanTxtPath = targetTxt;
                } else {
                    cleanTxtPath = convPath;
                }
            } else {
                updateTask(task.id, { status: 'error', error: `暂不支持 .${ext} 格式重排`, stepText: '格式不支持' });
                return;
            }

            if (tasks.get(task.id)?.status !== 'running') return;

            if (!autoBuild) {
                // 送进制作台微调
                if (presetChapters.length === 0) {
                    const pv = await previewTxtChapters(cleanTxtPath, 40);
                    if (pv.ok) presetChapters = pv.chapters;
                }
                const draft = saveDraft({
                    workDir: jobDir,
                    txtPath: cleanTxtPath,
                    fileName: path.basename(cleanTxtPath),
                    sizeBytes: fs.statSync(cleanTxtPath).size,
                    title: finalTitle,
                    author: finalAuthor,
                    chapters: presetChapters,
                    coverDataUri,
                    fromZlib: true
                });
                updateTask(task.id, {
                    status: 'done',
                    percent: 100,
                    stepText: '已送入制作台',
                    result: { mode: 'draft', draftId: draft.id, title: finalTitle, chapterCount: presetChapters.length }
                }, '草稿就绪，可在制作台微调章节与封面');
                return;
            }

            // 一步成书：若缺作者或封面，联网补齐
            if (!coverDataUri || !finalAuthor) {
                updateTask(task.id, { percent: 78, stepText: '正在补全作者与高清封面…' }, '联网检索元数据与高清封面…');
                try {
                    const meta = await lookupMetaAndCover(finalTitle, finalAuthor);
                    if (meta && meta.ok) {
                        if (!finalAuthor && meta.author) finalAuthor = meta.author;
                        if (!coverDataUri && meta.cover_data) coverDataUri = meta.cover_data;
                    }
                } catch (e) {}
            }

            updateTask(task.id, { percent: 86, stepText: '正在按 EasyPub 格式生成 EPUB…' }, '调用 Pandoc + 内联古典样式打包 EPUB…');
            const built = await buildEpubFromTxt({
                txtPath: cleanTxtPath,
                title: finalTitle,
                author: finalAuthor || '未知作者',
                chapterMarkers: presetChapters,
                coverDataUri,
                taskId: task.id
            });
            try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}

            if (!built.ok) {
                updateTask(task.id, { status: 'error', error: built.error || 'EPUB 生成失败', stepText: '转换失败' });
                return;
            }

            updateTask(task.id, {
                status: 'done',
                percent: 100,
                stepText: `成书完成（${built.chapterCount} 章）`,
                result: {
                    mode: 'epub',
                    bookId: built.bookId,
                    fileName: built.fileName,
                    title: finalTitle,
                    author: finalAuthor,
                    chapterCount: built.chapterCount
                }
            }, `已生成《${built.fileName}》并入库`);
        } catch (err) {
            try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
            updateTask(task.id, { status: 'error', error: err.message || String(err), stepText: '任务异常' });
        }
    })();

    return task;
}

// ── 后台任务 2：网文源（UU 精校源 / 笔趣阁常规源 / 久久）下载 → 一步成书或进制作台 ─
function startNovelDownloadTask({ query, mode = 'ordinary', autoBuild = true }) {
    const raw = String(query || '').replace(/\uFF20/g, '@').trim();
    const at = raw.indexOf('@');
    const titlePart = (at >= 0 ? raw.slice(0, at) : raw).trim();
    const authorPart = (at >= 0 ? raw.slice(at + 1) : '').trim();
    const task = createTask('novel-download', titlePart);

    (async () => {
        const jobDir = path.join(DRAFTS_DIR, 'nv_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'));
        fs.mkdirSync(jobDir, { recursive: true });
        try {
            const script = cfg.getScript('novel_dl.py');
            const args = ['-X', 'utf8', script, `--download-dir=${jobDir}`, titlePart, '--cookie-file', LN_COOKIE_FILE];
            if (authorPart) args.push(`--author=${authorPart}`);
            if (mode === 'ordinary') args.push('--ordinary-first');
            args.push('--ln-picker');

            updateTask(task.id, { percent: 5, stepText: mode === 'jx' ? '正在通过 UU 精校源抓取…' : '正在通过常规网文源抓取…' }, '启动网文下载引擎…');

            const runRes = await new Promise((resolve) => {
                let stdout = '';
                let stderr = '';
                const child = spawn(cfg.PYTHON_PATH, args, {
                    cwd: cfg.EASYPUB_DIR,
                    env: buildPythonEnv(),
                    windowsHide: true,
                    stdio: ['ignore', 'pipe', 'pipe']
                });
                taskChildren.set(task.id, child);

                const handleLines = (chunk) => {
                    const txt = chunk.toString('utf8');
                    stdout += txt;
                    for (const line of txt.split(/\r?\n/)) {
                        const s = line.trim();
                        if (!s) continue;
                        if (s.startsWith('@@PROGRESS ')) {
                            try {
                                const p = JSON.parse(s.slice(11));
                                if (p.stage === 'note') {
                                    updateTask(task.id, { stepText: String(p.text || '') }, String(p.text || ''));
                                } else if (p.total > 0) {
                                    const pct = Math.max(5, Math.min(72, Math.round(5 + (p.done / p.total) * 67)));
                                    updateTask(task.id, { percent: pct, stepText: `抓取 ${p.done}/${p.total} 章${p.source ? ' · ' + p.source : ''}` });
                                }
                            } catch (e) {}
                        } else if (!s.startsWith('{')) {
                            updateTask(task.id, {}, s);
                        }
                    }
                };
                if (child.stdout) child.stdout.on('data', handleLines);
                if (child.stderr) child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
                child.on('error', (e) => resolve({ code: -1, stdout, stderr: e.message }));
                child.on('close', (code) => {
                    if (taskChildren.get(task.id) === child) taskChildren.delete(task.id);
                    resolve({ code, stdout, stderr });
                });
            });

            if (tasks.get(task.id)?.status !== 'running') return;

            // 解析末行 JSON 标记
            let parsed = null;
            for (const line of runRes.stdout.split(/\r?\n/).reverse()) {
                const s = line.trim();
                if (s.startsWith('{')) {
                    try { parsed = JSON.parse(s); break; } catch (e) {}
                }
            }
            if (parsed && parsed.needPick && parsed.novelId) {
                updateTask(task.id, {
                    status: 'done',
                    percent: 100,
                    stepText: '命中轻小说，请在轻小说分卷页选卷下载',
                    result: { mode: 'linovelib-pick', novelId: String(parsed.novelId), title: parsed.title || titlePart, query: parsed.query || titlePart }
                });
                return;
            }

            // 查找产出的 txt 或 epub
            const produced = fs.readdirSync(jobDir)
                .filter((f) => /\.(txt|epub)$/i.test(f))
                .map((f) => path.join(jobDir, f))
                .filter((p) => fs.statSync(p).isFile());

            if (!produced.length) {
                const errMsg = (parsed && parsed.error) || '未在网文源找到该书，可试试精校源 Pro Max 或轻小说分卷';
                updateTask(task.id, { status: 'error', error: errMsg, stepText: '未找到或下载失败' });
                try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
                return;
            }

            const filePath = produced[0];
            if (filePath.toLowerCase().endsWith('.epub')) {
                const dst = path.join(cfg.LIBRARY_DIR, path.basename(filePath));
                fs.copyFileSync(filePath, dst);
                try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
                const books = await scanLibrary();
                const expectedId = makeBookId(dst);
                const found = books.find((b) => b.id === expectedId)
                    || books.find((b) => String(b.file || '').toLowerCase() === path.basename(dst).toLowerCase());
                broadcastEvent('library', { count: books.length });
                updateTask(task.id, {
                    status: 'done',
                    percent: 100,
                    stepText: '轻小说 EPUB 已入库',
                    result: { mode: 'epub', bookId: found ? found.id : expectedId, fileName: path.basename(dst), title: titlePart }
                });
                return;
            }

            // 产出 TXT
            let finalAuthor = authorPart;
            let coverDataUri = '';
            if (!autoBuild) {
                const pv = await previewTxtChapters(filePath, 40);
                const draft = saveDraft({
                    workDir: jobDir,
                    txtPath: filePath,
                    fileName: path.basename(filePath),
                    sizeBytes: fs.statSync(filePath).size,
                    title: titlePart,
                    author: finalAuthor,
                    chapters: pv.ok ? pv.chapters : [],
                    coverDataUri: '',
                    fromZlib: false
                });
                updateTask(task.id, {
                    status: 'done',
                    percent: 100,
                    stepText: '已送入制作台',
                    result: { mode: 'draft', draftId: draft.id, title: titlePart, chapterCount: draft.chapters.length }
                });
                return;
            }

            updateTask(task.id, { percent: 78, stepText: '正在查询作者与高清封面…' });
            try {
                const meta = await lookupMetaAndCover(titlePart, finalAuthor);
                if (meta && meta.ok) {
                    if (!finalAuthor && meta.author) finalAuthor = meta.author;
                    if (meta.cover_data) coverDataUri = meta.cover_data;
                }
            } catch (e) {}

            updateTask(task.id, { percent: 86, stepText: '正在分章并按 EasyPub 格式生成 EPUB…' });
            const built = await buildEpubFromTxt({
                txtPath: filePath,
                title: titlePart,
                author: finalAuthor || '未知作者',
                chapterMarkers: [],
                coverDataUri,
                taskId: task.id
            });
            try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}

            if (!built.ok) {
                updateTask(task.id, { status: 'error', error: built.error, stepText: '转换失败' });
                return;
            }
            updateTask(task.id, {
                status: 'done',
                percent: 100,
                stepText: `成书完成（${built.chapterCount} 章）`,
                result: { mode: 'epub', bookId: built.bookId, fileName: built.fileName, title: titlePart, author: finalAuthor, chapterCount: built.chapterCount }
            });
        } catch (err) {
            try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
            updateTask(task.id, { status: 'error', error: err.message || String(err), stepText: '下载异常' });
        }
    })();

    return task;
}

// ── 后台任务 3：哔哩轻小说查卷 & 下载分卷直接入库 ──────────────────────────────
async function queryLinovelibInfo(query) {
    const args = [String(query || '').trim(), '--info', '--json', '--cookie-file', LN_COOKIE_FILE];
    const res = await runPythonJson('linovelib.py', args, { timeoutMs: 45000 });
    return res.data || { success: false, error: res.error || '查询轻小说失败' };
}

function startLinovelibGetTask({ novelId, vols, title }) {
    const volList = Array.isArray(vols) ? vols.map(String).filter(Boolean) : [String(vols || '1')];
    const task = createTask('linovelib-download', `${title || novelId} (${volList.join(',')}卷)`);

    (async () => {
        const jobDir = path.join(DRAFTS_DIR, 'ln_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'));
        fs.mkdirSync(jobDir, { recursive: true });
        try {
            await proxyManager.ensureModeNode('lightnovel', 'web-linovelib').catch(() => {});
            const volArgs = volList.length ? ['--vol', ...volList] : [];
            const args = ['-X', 'utf8', cfg.getScript('linovelib.py'), String(novelId), '--get', '--json', '--out', jobDir, '--cookie-file', LN_COOKIE_FILE, ...volArgs];
            updateTask(task.id, { percent: 6, stepText: '正在抓取轻小说章节与插图…' });
            const runRes = await new Promise((resolve) => {
                let stdout = '';
                let stderr = '';
                const child = spawn(cfg.PYTHON_PATH, args, {
                    cwd: cfg.EASYPUB_DIR,
                    env: buildPythonEnv(),
                    windowsHide: true,
                    stdio: ['ignore', 'pipe', 'pipe']
                });
                taskChildren.set(task.id, child);
                if (child.stdout) {
                    child.stdout.on('data', (chunk) => {
                        const txt = chunk.toString('utf8');
                        stdout += txt;
                        for (const line of txt.split(/\r?\n/)) {
                            const s = line.trim();
                            if (s.startsWith('@@PROGRESS ')) {
                                try {
                                    const p = JSON.parse(s.slice(11));
                                    if (p.stage === 'note') updateTask(task.id, { stepText: String(p.text || '') }, String(p.text || ''));
                                    else if (p.total > 0) {
                                        const pct = Math.max(6, Math.min(95, Math.round(6 + (p.done / p.total) * 89)));
                                        updateTask(task.id, { percent: pct, stepText: `${p.stage === 'images' ? '插图' : '章节'} ${p.done}/${p.total}` });
                                    }
                                } catch (e) {}
                            }
                        }
                    });
                }
                if (child.stderr) child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
                child.on('error', (e) => resolve({ code: -1, stdout, stderr: e.message }));
                child.on('close', (code) => {
                    if (taskChildren.get(task.id) === child) taskChildren.delete(task.id);
                    resolve({ code, stdout, stderr });
                });
            });

            if (tasks.get(task.id)?.status !== 'running') return;
            const epubs = fs.readdirSync(jobDir).filter((f) => f.toLowerCase().endsWith('.epub'));
            if (!epubs.length) {
                updateTask(task.id, { status: 'error', error: '轻小说分卷下载未产出 EPUB（可能需要桌面刷新通行 Cookie 或切换节点）', stepText: '下载失败' });
                try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
                return;
            }
            const dst = path.join(cfg.LIBRARY_DIR, epubs[0]);
            fs.copyFileSync(path.join(jobDir, epubs[0]), dst);
            try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
            const books = await scanLibrary();
            const expectedId = makeBookId(dst);
            const found = books.find((b) => b.id === expectedId)
                || books.find((b) => String(b.file || '').toLowerCase() === path.basename(dst).toLowerCase());
            broadcastEvent('library', { count: books.length });
            updateTask(task.id, {
                status: 'done',
                percent: 100,
                stepText: '轻小说 EPUB 已入库',
                result: { mode: 'epub', bookId: found ? found.id : expectedId, fileName: epubs[0], title: title || epubs[0] }
            });
        } catch (err) {
            try { fs.rmSync(jobDir, { recursive: true, force: true }); } catch (e) {}
            updateTask(task.id, { status: 'error', error: err.message || String(err), stepText: '下载异常' });
        }
    })();

    return task;
}

// ── 精选推荐榜单 ──────────────────────────────────────────────────────────────
async function fetchRecommendations({ mode = 'all', sort = 'monthvisit', page = 1, count = 14 } = {}) {
    const args = mode === 'lightnovel'
        ? ['--source', 'linovelib', '--sort', String(sort || 'monthvisit'), '--pages', '1', '--pick', '30', '--json']
        : ['--source', 'all', '--pick', String(count || 14), '--batch', String(page || 1), '--json', '--enrich'];
    const res = await runPythonJson('rank_pool.py', args, { timeoutMs: 45000 });
    return res.data || { ok: false, items: [], error: res.error || '加载推荐失败' };
}

// ── 传输通道：百度网盘 (bypy) / WiFi 传书 / 云盘 / 上传本地 EPUB ─────────────
const WIFI_URLS_FILE = path.join(cfg.DATA_DIR, 'wifi_urls.json');

function getRecentWifiUrls() {
    try {
        if (!fs.existsSync(WIFI_URLS_FILE)) return [];
        const arr = JSON.parse(fs.readFileSync(WIFI_URLS_FILE, 'utf8'));
        return Array.isArray(arr) ? arr.slice(0, 8) : [];
    } catch (e) { return []; }
}

function saveRecentWifiUrl(urlStr) {
    const clean = String(urlStr || '').trim();
    if (!clean) return;
    const list = [clean, ...getRecentWifiUrls().filter((u) => u !== clean)].slice(0, 8);
    try { fs.writeFileSync(WIFI_URLS_FILE, JSON.stringify(list, null, 2), 'utf8'); } catch (e) {}
}

function getTransferStatus() {
    const kst = kindleUpload.getKindleAuthStatus();
    return {
        kindleReady: kst.authorized && kst.hasBrowser,
        kindleStatus: kst,
        recentWifiUrls: getRecentWifiUrls()
    };
}

async function probeKindleStatus() {
    const pUrl = proxyManager.getProxyUrl() || '';
    const res = await kindleUpload.probeKindleAuth({ proxyUrl: pUrl });
    broadcastEvent('transfer', getTransferStatus());
    return Object.assign({}, res, { transfer: getTransferStatus() });
}

async function startKindleRemoteAuth() {
    const pUrl = proxyManager.getProxyUrl() || '';
    const res = await kindleUpload.startRemoteKindleAuth({
        proxyUrl: pUrl,
        onUpdate: (info) => {
            const ev = info && info.event ? String(info.event) : '';
            broadcastEvent('transfer', Object.assign(getTransferStatus(), { authEvent: ev }));
        }
    });
    broadcastEvent('transfer', Object.assign(getTransferStatus(), { authEvent: 'started' }));
    return Object.assign({}, res, { transfer: getTransferStatus() });
}

function getKindleRemoteFrame() {
    return kindleUpload.getRemoteKindleFrame();
}

async function sendKindleRemoteInput(payload) {
    return await kindleUpload.sendRemoteKindleInput(payload);
}

async function confirmKindleRemoteAuth() {
    const res = await kindleUpload.confirmRemoteKindleAuth();
    const tr = getTransferStatus();
    broadcastEvent('transfer', Object.assign(tr, { authEvent: res && res.ok ? 'authorized' : '' }));
    return Object.assign({}, res, { transfer: tr });
}

function stopKindleRemoteAuth() {
    const res = kindleUpload.stopRemoteKindleAuth();
    const tr = getTransferStatus();
    broadcastEvent('transfer', tr);
    return Object.assign({}, res, { transfer: tr });
}

async function importKindleCookiesAuth(cookieText) {
    const pUrl = proxyManager.getProxyUrl() || '';
    const res = await kindleUpload.importKindleCookies(cookieText, { proxyUrl: pUrl });
    broadcastEvent('transfer', getTransferStatus());
    return Object.assign({}, res, { transfer: getTransferStatus() });
}

function clearKindleAuthSession() {
    kindleUpload.clearKindleAuth();
    const tr = getTransferStatus();
    broadcastEvent('transfer', tr);
    return { ok: true, transfer: tr };
}

function startKindleUploadTask({ bookIds = [] }) {
    const recs = resolveBookPaths(bookIds);
    if (!recs.length) return { ok: false, error: '请先选择要发送的 EPUB 文件' };
    const title = recs.length === 1 ? `Kindle 传书 · ${recs[0].title}` : `Kindle 传书 · ${recs.length} 本书`;
    const task = createTask('kindle-upload', title);

    (async () => {
        try {
            const pUrl = proxyManager.getProxyUrl() || '';
            const res = await kindleUpload.sendFilesToKindle(recs.map((r) => r.path), {
                proxyUrl: pUrl,
                onStep: (pct, text) => {
                    if (tasks.get(task.id)?.status !== 'running') return;
                    updateTask(task.id, { percent: pct, stepText: text }, text);
                }
            });
            if (tasks.get(task.id)?.status !== 'running') return;
            if (res && res.ok) {
                updateTask(task.id, {
                    status: 'done',
                    percent: 100,
                    stepText: '已推送到 Kindle 云端',
                    result: { mode: 'transfer', channel: 'kindle', count: recs.length }
                }, res.note || '已发送到 Amazon Send to Kindle');
            } else {
                if (res && res.needAuth) {
                    broadcastEvent('transfer', getTransferStatus());
                }
                updateTask(task.id, {
                    status: 'error',
                    stepText: (res && res.needAuth) ? 'Kindle 授权已过期' : 'Kindle 传书失败',
                    error: (res && res.error) || '推送失败'
                });
            }
        } catch (err) {
            updateTask(task.id, { status: 'error', stepText: 'Kindle 传书异常', error: err.message || String(err) });
        }
    })();

    return { ok: true, task };
}

async function saveUploadedEpub(fileName, buffer) {
    const base = cfg.sanitizeFileName(path.basename(fileName, path.extname(fileName)), 'uploaded');
    const dst = path.join(cfg.LIBRARY_DIR, `${base}.epub`);
    fs.writeFileSync(dst, buffer);
    const books = await scanLibrary();
    const expectedId = makeBookId(dst);
    const found = books.find((b) => b.id === expectedId)
        || books.find((b) => String(b.file || '').toLowerCase() === path.basename(dst).toLowerCase());
    broadcastEvent('library', { count: books.length });
    return { ok: true, bookId: found ? found.id : expectedId, fileName: path.basename(dst), books };
}

async function clearReadyBooks() {
    let removed = 0;
    try {
        for (const f of fs.readdirSync(cfg.LIBRARY_DIR)) {
            if (!f.toLowerCase().endsWith('.epub')) continue;
            const full = path.join(cfg.LIBRARY_DIR, f);
            try { fs.unlinkSync(full); removed++; } catch (e) {}
        }
    } catch (e) {}
    await scanLibrary();
    broadcastEvent('library', { count: 0 });
    return { ok: true, removed };
}

function resolveBookPaths(bookIds = []) {
    const out = [];
    for (const id of bookIds) {
        const rec = getBookRecord(id);
        if (rec && cfg.isPathInside(cfg.LIBRARY_DIR, rec.path) && fs.existsSync(rec.path)) {
            out.push(rec);
        }
    }
    return out;
}

function startWifiUploadTask({ bookIds = [], url = '' }) {
    const recs = resolveBookPaths(bookIds);
    if (!recs.length) return { ok: false, error: '请先选择要传输的 EPUB 文件' };
    let fullUrl = String(url || '').trim();
    if (!fullUrl) return { ok: false, error: '请输入阅读器 WiFi 传书地址（如 192.168.1.5:8080）' };
    if (!/^https?:\/\//i.test(fullUrl)) fullUrl = 'http://' + fullUrl;
    saveRecentWifiUrl(fullUrl);

    const title = recs.length === 1 ? `WiFi 传书 · ${recs[0].title}` : `WiFi 传书 · ${recs.length} 本书`;
    const task = createTask('wifi-upload', title);

    (async () => {
        const stageDir = path.join(cfg.WORK_DIR, 'wf_' + Date.now() + '_' + crypto.randomBytes(3).toString('hex'));
        fs.mkdirSync(stageDir, { recursive: true });
        try {
            for (const r of recs) {
                fs.copyFileSync(r.path, path.join(stageDir, path.basename(r.path)));
            }
            const script = cfg.getScript('wifi_upload.py');
            if (!fs.existsSync(script)) {
                updateTask(task.id, { status: 'error', error: '未找到 wifi_upload.py', stepText: '传书失败' });
                return;
            }
            updateTask(task.id, { percent: 15, stepText: `正在连接 ${fullUrl} 发送…` }, `WiFi 目标：${fullUrl}`);

            const runRes = await new Promise((resolve) => {
                let stdout = '';
                let stderr = '';
                const child = spawn(cfg.PYTHON_PATH, ['-X', 'utf8', '-u', script, '--download-dir', stageDir, '--delay', '2.0', '--url', fullUrl], {
                    cwd: cfg.EASYPUB_DIR,
                    env: buildPythonEnv({ CHROMEDRIVER_PATH: path.join(cfg.EASYPUB_DIR, 'chromedriver.exe') }),
                    windowsHide: true,
                    stdio: ['pipe', 'pipe', 'pipe']
                });
                taskChildren.set(task.id, child);
                try {
                    child.stdin.write(fullUrl + '\n');
                    child.stdin.end();
                } catch (e) {}
                if (child.stdout) {
                    child.stdout.on('data', (c) => {
                        const txt = c.toString('utf8');
                        stdout += txt;
                        for (const line of txt.split(/\r?\n/)) {
                            const s = line.trim();
                            if (s) updateTask(task.id, { percent: 60 }, s.slice(0, 180));
                        }
                    });
                }
                if (child.stderr) child.stderr.on('data', (c) => { stderr += c.toString('utf8'); });
                child.on('error', (e) => resolve({ code: -1, stdout, stderr: e.message }));
                child.on('close', (code) => {
                    if (taskChildren.get(task.id) === child) taskChildren.delete(task.id);
                    resolve({ code, stdout, stderr });
                });
            });

            if (tasks.get(task.id)?.status !== 'running') return;
            if (runRes.code === 0) {
                updateTask(task.id, {
                    status: 'done',
                    percent: 100,
                    stepText: 'WiFi 传书已发送',
                    result: { mode: 'transfer', channel: 'wifi', count: recs.length }
                });
            } else {
                updateTask(task.id, {
                    status: 'error',
                    stepText: 'WiFi 传书失败',
                    error: (runRes.stderr || runRes.stdout || '请确认阅读器与电脑在同一 WiFi 且传书页已打开').trim().slice(0, 180)
                });
            }
        } catch (err) {
            updateTask(task.id, { status: 'error', stepText: 'WiFi 传书异常', error: err.message || String(err) });
        } finally {
            try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch (e) {}
        }
    })();

    return { ok: true, task };
}

function shutdown() {
    try { kindleUpload.stopRemoteKindleAuth(); } catch (e) {}
    for (const ch of taskChildren.values()) {
        try { ch.kill(); } catch (e) {}
    }
    taskChildren.clear();
    try { zlibManager.cancelDownload(); } catch (e) {}
    try { proxyManager.stop(); } catch (e) {}
}

module.exports = {
    sseClients,
    broadcastEvent,
    proxyManager,
    zlibManager,
    listTasks,
    cancelTask,
    scanLibrary,
    getBookRecord,
    getBookCoverPath,
    updateBookMeta,
    deleteBooks,
    syncBooksToCloud,
    getTransferStatus,
    probeKindleStatus,
    startKindleRemoteAuth,
    getKindleRemoteFrame,
    sendKindleRemoteInput,
    confirmKindleRemoteAuth,
    stopKindleRemoteAuth,
    importKindleCookiesAuth,
    clearKindleAuthSession,
    saveUploadedEpub,
    clearReadyBooks,
    startKindleUploadTask,
    startWifiUploadTask,
    getDraft,
    createDraftFromUploadedTxt,
    previewTxtChapters,
    lookupMetaAndCover,
    buildEpubFromTxt,
    startZlibDownloadTask,
    startNovelDownloadTask,
    queryLinovelibInfo,
    startLinovelibGetTask,
    fetchRecommendations,
    shutdown
};
