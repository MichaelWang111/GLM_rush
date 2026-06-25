@echo off
echo [*] Starting PaddleOCR server on port 9900...
set PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True
set PADDLE_PDX_MODEL_SOURCE=BOS
D:\Envs\miniconda3\envs\ocr_env_cu129\python.exe ocr_server.py
