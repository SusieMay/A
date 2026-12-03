#!/usr/bin/env python3
import asyncio
import json
import os
import urllib.error
import urllib.request

import websockets

LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = 8022
SSH_KEY = "/etc/gcp-ssh/ssh_key"
SSH_USER = os.environ.get("GCP_SSH_USER", "").strip()
SUPABASE_URL = os.environ.get("SUPABASE_URL", "").rstrip("/")
SUPABASE_ANON_KEY = os.environ.get("SUPABASE_ANON_KEY", "")
ALLOWED_EMAIL = os.environ.get("GCP_SSH_ALLOWED_EMAIL", "").strip().lower()


def verify_supabase_token(token):
    if not SUPABASE_URL or not SUPABASE_ANON_KEY:
        raise RuntimeError("Brak konfiguracji Supabase na serwerze")

    request = urllib.request.Request(
        SUPABASE_URL + "/auth/v1/user",
        headers={
            "Authorization": "Bearer " + token,
            "apikey": SUPABASE_ANON_KEY,
        },
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        user = json.loads(response.read().decode("utf-8"))

    email = str(user.get("email", "")).strip().lower()
    if ALLOWED_EMAIL and email != ALLOWED_EMAIL:
        raise PermissionError("To konto nie ma dostępu do SSH")
    return user


async def send(websocket, payload):
    await websocket.send(json.dumps(payload, ensure_ascii=False))


async def bridge(websocket):
    try:
        first = json.loads(await asyncio.wait_for(websocket.recv(), timeout=15))
    except Exception:
        await send(websocket, {"type": "error", "message": "Nie podano danych uwierzytelnienia."})
        await websocket.close()
        return

    if first.get("type") != "auth":
        await send(websocket, {"type": "error", "message": "Oczekiwano uwierzytelnienia."})
        await websocket.close()
        return

    try:
        await asyncio.to_thread(verify_supabase_token, str(first.get("token", "")))
    except urllib.error.HTTPError:
        await send(websocket, {"type": "error", "message": "Nieprawidłowa lub wygasła sesja Supabase."})
        await websocket.close()
        return
    except Exception as exc:
        await send(websocket, {"type": "error", "message": str(exc)})
        await websocket.close()
        return

    cols = max(20, min(500, int(first.get("cols", 80))))
    rows = max(5, min(200, int(first.get("rows", 24))))

    try:
        env = os.environ.copy()
        env["TERM"] = "xterm-256color"
        process = await asyncio.create_subprocess_exec(
            "ssh",
            "-tt",
            "-F", "/dev/null",
            "-i", SSH_KEY,
            "-o", "IdentitiesOnly=yes",
            "-o", "BatchMode=yes",
            "-o", "StrictHostKeyChecking=no",
            "-o", "UserKnownHostsFile=/dev/null",
            "-o", "ConnectTimeout=10",
            "%s@127.0.0.1" % SSH_USER,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            env=env,
        )
        if process.returncode is not None:
            raise RuntimeError("proces SSH zakończył się natychmiast")
        process.stdin.write(("stty rows %d cols %d\n" % (rows, cols)).encode("utf-8"))
        await process.stdin.drain()
    except Exception as exc:
        await send(websocket, {"type": "error", "message": "Nie udało się połączyć z lokalnym SSH: %s" % exc})
        await websocket.close()
        return

    async def read_ssh():
        try:
            async for data in process.stdout:
                await send(websocket, {"type": "stdout", "data": data.decode("utf-8", "replace")})
        except Exception:
            pass

    async def read_stderr():
        try:
            async for data in process.stderr:
                await send(websocket, {"type": "stdout", "data": data.decode("utf-8", "replace")})
        except Exception:
            pass

    ssh_read = asyncio.create_task(read_ssh())
    ssh_error = asyncio.create_task(read_stderr())

    try:
        async for raw in websocket:
            try:
                message = json.loads(raw)
            except Exception:
                continue

            kind = message.get("type")
            if kind == "stdin":
                process.stdin.write(str(message.get("data", "")).encode("utf-8"))
                await process.stdin.drain()
            elif kind == "resize":
                cols = max(20, min(500, int(message.get("cols", cols))))
                rows = max(5, min(200, int(message.get("rows", rows))))
                process.stdin.write(("stty rows %d cols %d\n" % (rows, cols)).encode("utf-8"))
                await process.stdin.drain()
    except websockets.ConnectionClosed:
        pass
    finally:
        ssh_read.cancel()
        ssh_error.cancel()
        if process.returncode is None:
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), timeout=3)
            except asyncio.TimeoutError:
                process.kill()
                await process.wait()


async def main():
    async with websockets.serve(bridge, LISTEN_HOST, LISTEN_PORT, max_size=1024 * 1024):
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
