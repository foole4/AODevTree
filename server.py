"""AODevTree: local, query-only memory map for the Windows Albion client."""
import argparse
import ctypes as c
from ctypes import wintypes as w
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser

ROOT = Path(__file__).resolve().parent
CLIENTS = {"albion-online.exe", "albiononline.exe", "albion online.exe"}
ASSETS = {"/": "index.html", "/index.html": "index.html", "/app.js": "app.js",
          "/memory.js": "memory.js", "/style.css": "style.css"}
MIME = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}
QUERY_INFORMATION = 0x0400
SNAP_PROCESS = 0x02
MEM_FREE = 0x10000
MEM_COMMIT = 0x1000
KINDS = {0x20000: "Private", 0x40000: "Mapped", 0x1000000: "Image"}
FLAGS = {1: "---", 2: "R--", 4: "RW-", 8: "RC-", 16: "--X", 32: "R-X",
         64: "RWX", 128: "RCX"}


class Entry(c.Structure):
    _fields_ = [
        ("dwSize", w.DWORD), ("cntUsage", w.DWORD), ("pid", w.DWORD),
        ("heap", c.c_size_t), ("module", w.DWORD), ("threads", w.DWORD),
        ("parent", w.DWORD), ("priority", w.LONG), ("flags", w.DWORD),
        ("exe", w.WCHAR * 260),
    ]


class Region(c.Structure):
    _fields_ = [
        ("base", c.c_void_p), ("allocation", c.c_void_p), ("initial", w.DWORD),
        ("partition", w.WORD), ("size", c.c_size_t), ("state", w.DWORD),
        ("protect", w.DWORD), ("kind", w.DWORD),
    ]


def protection(value):
    return FLAGS.get(value & 255, "—") + (" Guard" if value & 256 else "")


def windows_map():
    if os.name != "nt" or c.sizeof(c.c_void_p) != 8:
        raise RuntimeError("Для карты Albion нужны Windows и 64-битный Python.")
    kernel = c.WinDLL("kernel32", use_last_error=True)

    def bind(name, result, *args):
        fn = getattr(kernel, name)
        fn.restype, fn.argtypes = result, args
        return fn

    snapshot = bind("CreateToolhelp32Snapshot", w.HANDLE, w.DWORD, w.DWORD)
    first = bind("Process32FirstW", w.BOOL, w.HANDLE, c.POINTER(Entry))
    following = bind("Process32NextW", w.BOOL, w.HANDLE, c.POINTER(Entry))
    close = bind("CloseHandle", w.BOOL, w.HANDLE)
    open_process = bind("OpenProcess", w.HANDLE, w.DWORD, w.BOOL, w.DWORD)
    query = bind("VirtualQueryEx", c.c_size_t, w.HANDLE, c.c_void_p,
                 c.POINTER(Region), c.c_size_t)
    image_name = bind("QueryFullProcessImageNameW", w.BOOL, w.HANDLE, w.DWORD,
                      w.LPWSTR, c.POINTER(w.DWORD))

    snap = snapshot(SNAP_PROCESS, 0)
    if snap == c.c_void_p(-1).value:
        raise c.WinError(c.get_last_error())
    try:
        entry = Entry()
        entry.dwSize = c.sizeof(entry)
        ok = first(snap, c.byref(entry))
        while ok and entry.exe.lower() not in CLIENTS:
            ok = following(snap, c.byref(entry))
        if not ok:
            raise RuntimeError("Клиент Albion Online не найден. Запустите игру и повторите запрос.")
    finally:
        close(snap)

    handle = open_process(QUERY_INFORMATION, False, entry.pid)
    if not handle:
        raise c.WinError(c.get_last_error())
    try:
        # Check for PID reuse before collecting metadata.
        name = c.create_unicode_buffer(32768)
        length = w.DWORD(len(name))
        if not image_name(handle, 0, name, c.byref(length)):
            raise c.WinError(c.get_last_error())
        if Path(name.value).name.lower() != entry.exe.lower():
            raise RuntimeError("Клиент перезапущен. Обновите карту.")
        regions = []
        address = 0
        info = Region()
        while True:
            if not query(handle, address, c.byref(info), c.sizeof(info)):
                error = c.get_last_error()
                if error == 87 and regions:  # above the highest user address
                    break
                raise c.WinError(error)
            base = info.base or 0
            if base + info.size <= address:
                raise RuntimeError("Не удалось определить границы региона.")
            address = base + info.size
            if info.state == MEM_FREE:
                continue
            regions.append(dict(base=hex(base), allocation=hex(info.allocation or base),
                                size=info.size, kind=KINDS.get(info.kind, "Other"),
                                state="Commit" if info.state == MEM_COMMIT else "Reserve",
                                flags=protection(info.protect)))
        return dict(name=entry.exe, pid=entry.pid, regions=regions)
    finally:
        close(handle)


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        host = "127.0.0.1:" + str(self.server.server_port)
        if (self.headers.get("Host") != host or
                self.headers.get("Origin", "http://" + host) != "http://" + host or
                self.headers.get("Sec-Fetch-Site") == "cross-site"):
            self.send_error(403)
            return
        status = 200
        if self.path == "/api/map":
            mime = "application/json"
            try:
                data = windows_map()
            except (OSError, RuntimeError) as exc:
                status = 503
                message = str(exc)
                if getattr(exc, "winerror", None) == 5:
                    message = "Windows запретила запрос карты. Доступны пример и локальные снимки."
                data = {"error": message}
            body = json.dumps(data).encode()
        elif self.path in ASSETS:
            path = ROOT / ASSETS[self.path]
            mime, body = MIME[path.suffix], path.read_bytes()
        else:
            self.send_error(404)
            return
        self.send_response(status)
        self.send_header("Content-Type", mime + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=7778)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        url = f"http://127.0.0.1:{server.server_port}/"
        print(f"AODevTree  {url}  (Ctrl+C to stop)", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
