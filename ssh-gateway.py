#!/usr/bin/env python3
"""WebSocket gateway that gives a Supabase-authenticated user a login shell on this VM."""
import asyncio
import codecs
import contextlib
import fcntl
import json
import os
import pty
import signal
import struct
import sys
import termios

import jwt
import websockets

LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = 8022
AUTH_TIMEOUT = 15
ALLOWED_EMAIL = os.environ.get("GCP_SSH_ALLOWED_EMAIL", "").strip().lower()
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
JWKS_PATH = os.environ.get("GCP_SSH_JWKS", "/etc/gcp-ssh/jwks.json")

if not ALLOWED_EMAIL or not SUPABASE_URL:
    sys.exit("Brak GCP_SSH_ALLOWED_EMAIL lub SUPABASE_URL.")


def load_keys():
    try:
        with open(JWKS_PATH, encoding="utf-8") as handle:
            keyset = jwt.PyJWKSet.from_dict(json.load(handle))
    except OSError as exc:
        sys.exit(f"Nie można odczytać JWKS: {exc}")
    return {key.key_id: key.key for key in keyset.keys}


KEYS = load_keys()


def verify_token(token):
    key = KEYS.get(jwt.get_unverified_header(token).get("kid"))
    if key is None:
        raise ValueError("nieznany klucz podpisu")
    claims = jwt.decode(
        token,
        key,
        algorithms=["ES256"],
        audience="authenticated",
        issuer=SUPABASE_URL + "/auth/v1",
    )
    if claims.get("role") != "authenticated" or str(claims.get("email", "")).lower() != ALLOWED_EMAIL:
        raise PermissionError("To konto nie ma dostępu do terminala.")


def clamp(value, low, high, default):
    try:
        return max(low, min(high, int(value)))
    except (TypeError, ValueError):
        return default


def set_window_size(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


def start_shell(cols, rows):
    pid, fd = pty.fork()
    if pid == 0:
        try:
            set_window_size(0, cols, rows)
            os.chdir(os.path.expanduser("~"))
            env = {k: v for k, v in os.environ.items() if not k.startswith(("GCP_SSH_", "SUPABASE_"))}
            env.setdefault("LANG", "C.UTF-8")
            env["TERM"] = "xterm-256color"
            os.execvpe("bash", ["bash", "-l"], env)
        finally:
            os._exit(1)
    os.set_blocking(fd, False)
    return pid, fd


def read_chunk(fd):
    try:
        return os.read(fd, 65536)
    except BlockingIOError:
        return None
    except OSError:
        return b""


async def send(websocket, payload):
    await websocket.send(json.dumps(payload, ensure_ascii=False))


async def notify(websocket, payload):
    with contextlib.suppress(websockets.ConnectionClosed):
        await send(websocket, payload)


async def pump_output(websocket, fd):
    loop = asyncio.get_running_loop()
    chunks = asyncio.Queue()
    decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")

    def on_readable():
        chunk = read_chunk(fd)
        if chunk is not None:
            chunks.put_nowait(chunk)

    loop.add_reader(fd, on_readable)
    try:
        while chunk := await chunks.get():
            await send(websocket, {"type": "stdout", "data": decoder.decode(chunk)})
    finally:
        loop.remove_reader(fd)


async def write_all(fd, data):
    view = memoryview(data)
    while view:
        try:
            view = view[os.write(fd, view):]
        except BlockingIOError:
            await asyncio.sleep(0.01)


async def pump_input(websocket, fd):
    async for raw in websocket:
        try:
            message = json.loads(raw)
        except ValueError:
            continue
        if not isinstance(message, dict):
            continue
        if message.get("type") == "stdin":
            await write_all(fd, str(message.get("data", "")).encode("utf-8"))
        elif message.get("type") == "resize":
            set_window_size(fd, clamp(message.get("cols"), 20, 500, 80), clamp(message.get("rows"), 5, 200, 24))


async def stop_shell(pid):
    for sig in (signal.SIGHUP, signal.SIGKILL):
        try:
            os.kill(pid, sig)
        except ProcessLookupError:
            return
        for _ in range(20):
            await asyncio.sleep(0.1)
            with contextlib.suppress(ChildProcessError):
                if os.waitpid(pid, os.WNOHANG)[0]:
                    return


async def handle(websocket):
    try:
        first = json.loads(await asyncio.wait_for(websocket.recv(), AUTH_TIMEOUT))
        if not isinstance(first, dict) or first.get("type") != "auth":
            raise PermissionError("Oczekiwano uwierzytelnienia.")
        verify_token(str(first.get("token", "")))
    except PermissionError as exc:
        print(f"auth rejected: {exc}", file=sys.stderr, flush=True)
        await notify(websocket, {"type": "error", "message": str(exc)})
        return
    except Exception as exc:
        print(f"auth rejected: {type(exc).__name__}: {exc}", file=sys.stderr, flush=True)
        await notify(websocket, {"type": "error", "message": "Nieprawidłowa lub wygasła sesja Supabase."})
        return

    pid, fd = start_shell(clamp(first.get("cols"), 20, 500, 80), clamp(first.get("rows"), 5, 200, 24))
    tasks = [asyncio.create_task(pump_output(websocket, fd)), asyncio.create_task(pump_input(websocket, fd))]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        await stop_shell(pid)
        os.close(fd)
    await notify(websocket, {"type": "closed"})


async def main():
    async with websockets.serve(handle, LISTEN_HOST, LISTEN_PORT, max_size=1 << 20):
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
