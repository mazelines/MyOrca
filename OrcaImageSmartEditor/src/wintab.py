"""Short-lived WinTab bridge. Request only pressure and inverted-tip status."""
import ctypes as c
from ctypes import wintypes as w
import sys
import time
import threading


class Context(c.Structure):
    _fields_ = [
        ("name", c.c_char * 40), ("options", w.UINT), ("status", w.UINT),
        ("locks", w.UINT), ("message", w.UINT), ("device", w.UINT),
        ("rate", w.UINT), ("data", w.DWORD), ("mode", w.DWORD), ("move", w.DWORD),
        ("down", w.DWORD), ("up", w.DWORD),
        # Remaining LOGCONTEXT fields retain the driver's default values.
        ("rest", c.c_byte * 512),
    ]


class Axis(c.Structure):
    _fields_ = [("minimum", w.LONG), ("maximum", w.LONG), ("units", w.UINT), ("resolution", w.DWORD)]


def main():
    wt = c.WinDLL("Wintab32.dll", winmode=0x800)  # LOAD_LIBRARY_SEARCH_SYSTEM32
    user = c.windll.user32
    ctx, pressure = Context(), Axis()
    if not wt.WTInfoA(4, 0, c.byref(ctx)):  # WTI_DEFSYSCTX
        return 1
    # The virtual system context uses UINT_MAX, referring to the default tablet.
    device = 0 if ctx.device == 0xffffffff else ctx.device
    if not wt.WTInfoA(100 + device, 15, c.byref(pressure)) or pressure.maximum <= pressure.minimum:
        return 1
    ctx.name = b"ImageSmartEditor"
    ctx.options &= ~4  # poll, no WT_PACKET messages
    ctx.data = ctx.move = 0x0002 | 0x0400  # PK_STATUS | PK_NORMAL_PRESSURE
    ctx.mode = ctx.down = ctx.up = 0
    user.CreateWindowExW.restype = w.HWND
    hwnd = w.HWND(user.CreateWindowExW(0, "STATIC", "ImageSmartEditor", 0, 0, 0, 0, 0, None, None, None, None))
    wt.WTOpenA.restype = w.HANDLE
    handle = w.HANDLE(wt.WTOpenA(hwnd, c.byref(ctx), True))
    if not handle:
        user.DestroyWindow(hwnd)
        return 1
    try:
        print("ready", pressure.maximum, flush=True)
        if "--check" in sys.argv:
            return 0
        packets = (w.UINT * 128)()
        message = w.MSG()
        last = None
        # Pipe EOF also releases the tablet if the owning worker is terminated.
        closed = threading.Event()
        def wait_for_worker():
            sys.stdin.buffer.read(1)
            closed.set()
        threading.Thread(target=wait_for_worker, daemon=True).start()
        while not closed.is_set():
            while user.PeekMessageW(c.byref(message), hwnd, 0, 0, 1):
                user.DispatchMessageW(c.byref(message))
            count = wt.WTPacketsGet(handle, 64, packets)
            for i in range(count):
                status, value = packets[2 * i:2 * i + 2]
                value = (value - pressure.minimum) / (pressure.maximum - pressure.minimum)
                current = (max(0, min(1, value)), int(bool(status & 0x10)))
                if current != last:
                    print(*current, int(time.time() * 1000), flush=True)
                    last = current
            time.sleep(.008)
    finally:
        wt.WTClose(handle)
        user.DestroyWindow(hwnd)


if __name__ == "__main__":
    sys.exit(main())
