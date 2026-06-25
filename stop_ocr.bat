@echo off
echo [*] Stopping PaddleOCR server...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :9900 ^| findstr LISTENING') do (
    taskkill /PID %%a /F 2>nul
)
echo [OK] Done