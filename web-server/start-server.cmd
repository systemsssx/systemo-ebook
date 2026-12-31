@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，请先安装 Node.js 18+：https://nodejs.org/
    pause
    exit /b 1
)

if not exist ".env" if not exist "data\auth.json" (
    echo ============================================================
    echo   EasyPub 手机服务器版 · 首次启动向导
    echo ============================================================
    set /p USER_PIN="请设置 6 位数字访问 PIN（直接回车将随机生成）："
    if not "%USER_PIN%"=="" (
        > ".env" (
            echo EASYPUB_WEB_PIN=%USER_PIN%
            echo EASYPUB_WEB_HOST=127.0.0.1
            echo EASYPUB_WEB_PORT=8766
            echo EASYPUB_WEB_HOSTNAME=localhost:8766
        )
        echo 已写入 .env，如需绑定域名与 Cloudflare 内网穿透，请编辑 .env。
    )
)

echo [EasyPub Server] 正在启动本地服务...
echo 浏览器访问：http://127.0.0.1:8766
echo 按 Ctrl+C 停止服务；如需开机无黑框后台常驻，请运行 install-autostart.ps1
echo.
node server.js
pause
