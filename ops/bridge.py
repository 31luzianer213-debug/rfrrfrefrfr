#!/usr/bin/env python3
"""Arena-side tunnel bridge.

- WebSocket server on 0.0.0.0:8899 (the VPS connects out to this through the
  e2b preview host; websockets are proxied by the platform).
- Local TCP listener on 127.0.0.1:2222 — my ssh client connects here and the
  traffic is relayed to the VPS's 127.0.0.1:22 through the tunnel.
- Plain HTTP endpoints on the same port: /ping, /vc.py, /i.sh (bootstrap for
  the VPS).

Protocol inside WS binary messages: struct "!BBI" (type, chan, len) + payload.
Types: 0=HELLO(secret), 1=OPEN(payload="host:port"), 2=DATA, 3=CLOSE,
4=OPEN_OK, 5=OPEN_FAIL.
"""
import asyncio
import os
import struct
import time
import websockets

PORT = int(os.environ.get("BRIDGE_PORT", "8899"))
LOCAL_LISTEN = ("127.0.0.1", int(os.environ.get("RELAY_PORT", "2222")))
DEFAULT_TARGET = b"127.0.0.1:22"
SECRET = os.environ.get("TSECRET", "TSEC-5ef4371d035ff7bfdb2b596f90689c46")
OPS = os.path.dirname(os.path.abspath(__file__))

T_HELLO, T_OPEN, T_DATA, T_CLOSE, T_OPEN_OK, T_OPEN_FAIL = 0, 1, 2, 3, 4, 5

state = {"ws": None}
tcp_map = {}          # chan -> asyncio StreamWriter
map_lock = asyncio.Lock()
send_lock = asyncio.Lock()
next_chan = [1]


def blog(msg):
    print("[%s] %s" % (time.strftime("%Y-%m-%d %H:%M:%S"), msg), flush=True)


def app_frame(t, chan, payload=b""):
    return struct.pack("!BBI", t, chan, len(payload)) + payload


async def ws_send(data):
    ws = state["ws"]
    if ws is None:
        raise RuntimeError("no tunnel connection")
    async with send_lock:
        await ws.send(data)


async def drop_chan(chan):
    async with map_lock:
        w = tcp_map.pop(chan, None)
    if w is not None:
        try:
            w.close()
        except Exception:
            pass


async def handler(ws, path):
    remote = getattr(ws, "remote_address", None)
    blog("WS connection attempt from %s (path=%s)" % (remote, path))
    if path != "/ws":
        return
    try:
        first = await asyncio.wait_for(ws.recv(), timeout=15)
    except Exception as e:
        blog("auth recv failed: %r" % (e,))
        return
    ok = False
    if isinstance(first, bytes) and len(first) >= 6:
        t, chan, ln = struct.unpack("!BBI", first[:6])
        if t == T_HELLO and first[6:6 + ln].decode(errors="replace") == SECRET:
            ok = True
    if not ok:
        blog("WS auth FAILED from %s" % (remote,))
        return
    blog("WS tunnel AUTHENTICATED from %s" % (remote,))
    old = state["ws"]
    state["ws"] = ws
    if old is not None and old is not ws:
        try:
            await old.close()
        except Exception:
            pass
    try:
        async for msg in ws:
            if not isinstance(msg, bytes) or len(msg) < 6:
                if msg == "ping":
                    async with send_lock:
                        await ws.send("pong")
                continue
            t, chan, ln = struct.unpack("!BBI", msg[:6])
            body = msg[6:6 + ln]
            if t == T_DATA:
                async with map_lock:
                    w = tcp_map.get(chan)
                if w is not None:
                    try:
                        w.write(body)
                        await w.drain()
                    except Exception:
                        await drop_chan(chan)
            elif t in (T_CLOSE, T_OPEN_FAIL):
                await drop_chan(chan)
            elif t == T_HELLO:
                pass
            elif t == T_OPEN_OK:
                pass
    except Exception as e:
        blog("tunnel read loop ended: %r" % (e,))
    finally:
        if state["ws"] is ws:
            state["ws"] = None
        blog("tunnel from %s disconnected" % (remote,))
        async with map_lock:
            chans = list(tcp_map.keys())
        for ch in chans:
            await drop_chan(ch)


async def local_handler(reader, writer):
    peer = writer.get_extra_info("peername")
    async with map_lock:
        chan = next_chan[0]
        next_chan[0] = 1 if next_chan[0] >= 254 else next_chan[0] + 1
        while chan in tcp_map:
            chan = next_chan[0]
            next_chan[0] = 1 if next_chan[0] >= 254 else next_chan[0] + 1
        tcp_map[chan] = writer
    try:
        await ws_send(app_frame(T_OPEN, chan, DEFAULT_TARGET))
    except Exception as e:
        blog("chan %d open failed (no tunnel?): %r" % (chan, e))
        async with map_lock:
            tcp_map.pop(chan, None)
        writer.close()
        return
    blog("chan %d: local connection from %s -> relay" % (chan, peer))
    try:
        while True:
            data = await reader.read(65536)
            if not data:
                break
            await ws_send(app_frame(T_DATA, chan, data))
    except Exception:
        pass
    finally:
        async with map_lock:
            tcp_map.pop(chan, None)
        try:
            await ws_send(app_frame(T_CLOSE, chan))
        except Exception:
            pass
        try:
            writer.close()
        except Exception:
            pass
        blog("chan %d closed" % chan)


def process_request(path, request_headers):
    if path in ("/i.sh", "/vc.py"):
        fp = os.path.join(OPS, path.strip("/"))
        try:
            with open(fp, "rb") as f:
                body = f.read()
            blog("HTTP GET %s -> %d bytes" % (path, len(body)))
            return (200, [("Content-Type", "text/plain"), ("Content-Length", str(len(body)))], body)
        except OSError:
            return (404, [("Content-Type", "text/plain")], b"not found")
    if path == "/ping":
        return (200, [("Content-Type", "text/plain")], b"pong")
    if path == "/status":
        up = "UP" if state["ws"] is not None else "DOWN-no-tunnel-client"
        body = ("tunnel:%s active_channels:%d\n" % (up, len(tcp_map))).encode()
        return (200, [("Content-Type", "text/plain")], body)
    if path == "/":
        return (200, [("Content-Type", "text/plain")], b"rtunnel bridge up")
    return None


async def main():
    blog("bridge starting on 0.0.0.0:%d (ws) + 127.0.0.1:%d (ssh relay)" % (PORT, LOCAL_LISTEN[1]))
    ws_server = await websockets.serve(
        handler,
        "0.0.0.0",
        PORT,
        process_request=process_request,
        max_size=20 * 1024 * 1024,
        ping_interval=20,
        ping_timeout=20,
    )
    local = await asyncio.start_server(local_handler, *LOCAL_LISTEN)
    async with ws_server, local:
        await asyncio.gather(ws_server.wait_closed(), local.serve_forever())


if __name__ == "__main__":
    asyncio.run(main())
