@echo off
echo ============================================
echo   GLM Coding Plan Rush - One-Click Start
echo ============================================
echo.

:: Check OCR server
curl -s http://127.0.0.1:9900/health >nul 2>&1
if %errorlevel% neq 0 (
    echo [WARN] OCR server not running. Start it first: start_ocr.bat
    echo.
)

:: Check if Chrome debug port is already running
curl -s http://127.0.0.1:9222/json/version >nul 2>&1
if %errorlevel%==0 (
    echo [OK] Chrome debug port already running
) else (
    echo [*] Starting Chrome with debug port...
    node launch-chrome.mjs
    echo [*] Chrome launched, waiting for debug port...
    :waitloop
    curl -s http://127.0.0.1:9222/json/version >nul 2>&1
    if %errorlevel% neq 0 (
        timeout /t 1 /nobreak >nul
        goto waitloop
    )
    echo [OK] Chrome debug port ready
)

echo.
echo [*] Starting monitor...
node index.mjs