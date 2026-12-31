'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

// 轻量自动加载同级 .env（零外部依赖，已设系统环境变量优先）
function loadDotEnv(envPath) {
    try {
        if (!fs.existsSync(envPath)) return;
        const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
        for (const raw of lines) {
            const line = raw.trim();
            if (!line || line.startsWith('#')) continue;
            const eq = line.indexOf('=');
            if (eq <= 0) continue;
            const key = line.slice(0, eq).trim();
            let val = line.slice(eq + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
            }
            if (key && process.env[key] === undefined) {
                process.env[key] = val;
            }
        }
    } catch (e) {}
}
loadDotEnv(path.join(ROOT_DIR, '.env'));

function resolveEasyPubDir() {
    const candidates = [
        process.env.EASYPUB_DIR,
        path.join(ROOT_DIR, 'core'),                                    // 独立服务器开箱包结构
        path.resolve(ROOT_DIR, '..'),                                   // Git 源码仓结构（web-server/ 在仓库根目录内）
        path.resolve(ROOT_DIR, '..', 'resources', 'app.asar.unpacked')  // 放在桌面解压包旁的结构
    ].filter(Boolean);
    for (const dir of candidates) {
        try {
            if (fs.existsSync(path.join(dir, 'zlib_manager.js')) || fs.existsSync(path.join(dir, 'epub_generator.py'))) {
                return path.resolve(dir);
            }
        } catch (e) {}
    }
    return path.resolve(ROOT_DIR, '..');
}

const EASYPUB_DIR = resolveEasyPubDir();
const DATA_DIR = path.join(ROOT_DIR, 'data');
const LIBRARY_DIR = path.join(DATA_DIR, 'library');
const WORK_DIR = path.join(DATA_DIR, 'work');
const COVER_CACHE_DIR = path.join(DATA_DIR, 'covers');
const LOGS_DIR = path.join(ROOT_DIR, 'logs');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const HOST = process.env.EASYPUB_WEB_HOST || '127.0.0.1';
const PORT = parseInt(process.env.EASYPUB_WEB_PORT || '8766', 10) || 8766;
const PUBLIC_HOSTNAME = process.env.EASYPUB_WEB_HOSTNAME || `localhost:${PORT}`;

for (const d of [DATA_DIR, LIBRARY_DIR, WORK_DIR, COVER_CACHE_DIR, LOGS_DIR]) {
    fs.mkdirSync(d, { recursive: true });
}

function findPython() {
    const candidates = [
        process.env.EASYPUB_PYTHON,
        path.join(EASYPUB_DIR, 'backend', 'easypub-backend.exe'),
        path.join(EASYPUB_DIR, 'dist-backend', 'easypub-backend', 'easypub-backend.exe'),
        path.resolve(EASYPUB_DIR, '..', 'backend', 'easypub-backend.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python314', 'python.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python313', 'python.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'python.exe'),
        path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'python.exe'),
        'python'
    ].filter(Boolean);
    for (const c of candidates) {
        if (c === 'python') return c;
        try {
            if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
        } catch (e) {}
    }
    return 'python';
}

const PYTHON_PATH = findPython();

function getScript(name) {
    return path.join(EASYPUB_DIR, name);
}

function sanitizeFileName(name, fallback = 'book') {
    const clean = String(name || '')
        .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90);
    return clean || fallback;
}

function isPathInside(parentDir, targetPath) {
    const rel = path.relative(path.resolve(parentDir), path.resolve(targetPath));
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function detectCloudDrives() {
    const home = os.homedir();
    const providers = [];
    const icloudBase = [path.join(home, 'iCloudDrive'), path.join(home, 'iCloud Drive')].find((p) => {
        try { return fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch (e) { return false; }
    });
    if (icloudBase) providers.push({ id: 'icloud', name: 'iCloud Drive', baseDir: icloudBase, targetDir: path.join(icloudBase, 'EasyPub') });

    const oneBase = [process.env.OneDrive, process.env.OneDriveConsumer, path.join(home, 'OneDrive')].filter(Boolean).find((p) => {
        try { return fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch (e) { return false; }
    });
    if (oneBase) providers.push({ id: 'onedrive', name: 'OneDrive', baseDir: oneBase, targetDir: path.join(oneBase, 'EasyPub') });

    return providers;
}

module.exports = {
    ROOT_DIR,
    EASYPUB_DIR,
    DATA_DIR,
    LIBRARY_DIR,
    WORK_DIR,
    COVER_CACHE_DIR,
    LOGS_DIR,
    PUBLIC_DIR,
    HOST,
    PORT,
    PUBLIC_HOSTNAME,
    PYTHON_PATH,
    getScript,
    sanitizeFileName,
    isPathInside,
    detectCloudDrives
};
