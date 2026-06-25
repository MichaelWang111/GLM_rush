"""
Global Ctrl+Z process killer for the rush script.

Usage:
  python hotkey_killer.py <pid>

It monitors global Ctrl+Z via WinAPI and kills the target PID tree.
"""
import ctypes
import subprocess
import sys
import time

VK_CONTROL = 0x11
VK_Z = 0x5A

user32 = ctypes.windll.user32


def key_down(vk):
    return bool(user32.GetAsyncKeyState(vk) & 0x8000)


def main():
    if len(sys.argv) < 2:
        sys.exit(1)

    pid = sys.argv[1]
    while True:
        if key_down(VK_CONTROL) and key_down(VK_Z):
            subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            return
        time.sleep(0.03)


if __name__ == "__main__":
    main()
