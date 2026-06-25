"""
Fast captcha position clicker using WinAPI.

Usage:
  python captcha_clicker.py <positions_json_path> [delay_ms]

Input JSON can be either:
  {"positions": [{"x": 1, "y": 2}, ...]}
  or a raw list: [{"x": 1, "y": 2}, ...]
"""
import ctypes
import json
import sys
import time

MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004

user32 = ctypes.windll.user32


def enable_dpi_awareness():
    # Prevent Windows display scaling from virtualizing SetCursorPos coordinates.
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)  # Per-monitor DPI aware
        return
    except Exception:
        pass
    try:
        user32.SetProcessDPIAware()
    except Exception:
        pass


def get_cursor_pos():
    class Point(ctypes.Structure):
        _fields_ = [("x", ctypes.c_long), ("y", ctypes.c_long)]

    point = Point()
    user32.GetCursorPos(ctypes.byref(point))
    return point.x, point.y


def click_at(x, y):
    # SetCursorPos is an immediate OS-level jump, no tweening.
    x = int(x)
    y = int(y)
    ok = user32.SetCursorPos(x, y)
    time.sleep(0.002)
    user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    time.sleep(0.002)
    user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
    actual_x, actual_y = get_cursor_pos()
    return bool(ok), actual_x, actual_y


def main():
    enable_dpi_awareness()

    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: python captcha_clicker.py <positions_json_path> [delay_ms]"}))
        sys.exit(1)

    positions_path = sys.argv[1]
    delay_ms = int(sys.argv[2]) if len(sys.argv) > 2 else 0

    with open(positions_path, "r", encoding="utf-8") as f:
        payload = json.load(f)

    positions = payload.get("positions", payload) if isinstance(payload, dict) else payload

    clicked = []
    for pos in positions:
        if "error" in pos:
            clicked.append({"char": pos.get("char"), "status": "skipped"})
            continue
        x = int(pos["x"])
        y = int(pos["y"])
        ok, actual_x, actual_y = click_at(x, y)
        if delay_ms > 0:
            time.sleep(delay_ms / 1000.0)
        clicked.append({
            "char": pos.get("char"),
            "status": "clicked" if ok else "set_cursor_failed",
            "x": x,
            "y": y,
            "actual_x": actual_x,
            "actual_y": actual_y,
        })

    print(json.dumps({"status": "ok", "clicked": clicked}, ensure_ascii=False))


if __name__ == "__main__":
    main()
