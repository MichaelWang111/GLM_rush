# GLM Coding Plan Rush

Automation helper for the GLM Coding subscription page. It attaches to a dedicated Chrome profile through CDP, clicks the target subscription button when it is ready, captures Tencent captcha images from network traffic, asks a local PaddleOCR server for target coordinates, and uses a separate clicker process to click the captcha points.

> Use responsibly. The script is designed for a local logged-in Chrome profile and stops when a real payment amount appears.

## What It Does

- Starts Chrome with remote debugging on port `9222` and a dedicated profile in `.chrome-debug`.
- Reuses login state from that dedicated profile.
- Waits until the `Pro` quarterly `特惠订阅` button is visible, enabled, and not in `订阅中` / loading state.
- Captures `cap_union_new_getcapbysig` captcha image URLs from Chrome network events.
- Sends the captcha image and screen bbox to a local PaddleOCR HTTP server.
- Runs a separate WinAPI clicker for instant cursor jumps and captcha clicks.
- Clicks the captcha confirm button, refreshes captcha on retry errors, and loops.
- Detects the payment dialog:
  - If no real amount is loaded, closes the dialog and retries.
  - If a real amount appears, waits for any key and exits.
- Provides a global `Ctrl+Z` kill switch while the Node process is running.

## Requirements

- Windows
- Chrome
- Node.js
- Conda environment named `ocr_env_cu129` with:
  - `paddleocr`
  - `paddlepaddle-gpu` or `paddlepaddle`
  - `Pillow`
  - `numpy`

The scripts currently expect Python at:

```text
D:\Envs\miniconda3\envs\ocr_env_cu129\python.exe
```

If your environment path differs, edit `PYTHON_EXE` in `index.mjs` and the Python path in `start_ocr.bat`.

## Install Node Dependencies

```bat
npm install
```

## Usage

Start the OCR server first and keep the window open:

```bat
start_ocr.bat
```

Then start the browser and monitor:

```bat
start.bat
```

Stop the OCR server when finished:

```bat
stop_ocr.bat
```

## Files

- `index.mjs`: main CDP automation loop.
- `launch-chrome.mjs`: launches Chrome with `--remote-debugging-port=9222` and `.chrome-debug` profile.
- `ocr_server.py`: local PaddleOCR HTTP server. It only returns recognized coordinates and does not click.
- `captcha_clicker.py`: separate WinAPI clicker that jumps directly to returned coordinates and clicks.
- `hotkey_killer.py`: global `Ctrl+Z` process killer for the running Node process tree.
- `start.bat`: one-click Chrome + monitor launcher.
- `start_ocr.bat`: starts the PaddleOCR server with model source checks disabled.
- `stop_ocr.bat`: kills the OCR server on port `9900`.
- `start_chrome.ps1`: PowerShell Chrome launcher alternative.

## Runtime Data

These paths are intentionally ignored by Git:

- `.chrome-debug/`: Chrome profile, login state, cache, extension state.
- `debug/`: captcha images, click positions, self-test logs.
- `node_modules/`: Node dependencies.
- `rpa_gui_auto/`: local reference project and private data.

## Notes

- The Chrome profile under `.chrome-debug` is separate from your daily Chrome profile.
- The first OCR server startup loads PaddleOCR models into memory/GPU. Keep it running for fast captcha handling.
- `start_ocr.bat` sets `PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True` to skip slow model host connectivity checks.
- Press `Ctrl+Z` globally to kill the running Node process tree if the mouse automation gets in the way.
