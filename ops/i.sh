#!/bin/sh
# rtunnel bootstrap — installs tunnel client + SSH key on the VPS
set -e
mkdir -p /root/.t
cat > /root/.t/vc.py << 'PYEOF'
#!/usr/bin/env python3
"""Outbound tunnel client (VPS side).

Connects OUT to the Arena sandbox bridge over WebSocket and relays
multiplexed TCP channels to a local target (default: sshd on 127.0.0.1:22).
Stdlib only — no pip dependencies needed on the VPS.

Env overrides:
  WS_URL   (default wss://8899-i1a6wqvho7i1wlhcbvlkl.e2b.app/ws)
  TARGET   (default 127.0.0.1:22)
  TSECRET  shared secret
  LOGF     log file path
"""
import os
import socket
import ssl
import struct
import base64
import threading
import time
import secrets

WS_URL = os.environ.get("WS_URL", "wss://8899-i1a6wqvho7i1wlhcbvlkl.e2b.app/ws")
TARGET = os.environ.get("TARGET", "127.0.0.1:22")
TSECRET = os.environ.get("TSECRET", "TSEC-5ef4371d035ff7bfdb2b596f90689c46")
LOGF = os.environ.get("LOGF", "/root/.t/tunnel.log")

T_HELLO, T_DATA, T_CLOSE, T_OPEN_OK, T_OPEN_FAIL = 0, 2, 3, 4, 5

_loglock = threading.Lock()


def log(msg):
    line = "[%s] %s" % (time.strftime("%Y-%m-%d %H:%M:%S"), msg)
    with _loglock:
        try:
            print(line, flush=True)
        except Exception:
            pass
        try:
            with open(LOGF, "a") as f:
                f.write(line + "\n")
        except Exception:
            pass


def app_frame(t, chan, payload=b""):
    return struct.pack("!BBI", t, chan, len(payload)) + payload


class WSClient:
    """Minimal RFC6455 WebSocket client (binary frames only)."""

    def __init__(self, url):
        if "://" not in url:
            raise ValueError("bad WS_URL")
        scheme, rest = url.split("://", 1)
        self.tls = scheme in ("wss", "https")
        path = "/"
        netloc = rest
        if "/" in rest:
            netloc, path = rest.split("/", 1)
            path = "/" + path
        if "@" in netloc:
            netloc = netloc.split("@", 1)[1]
        host, port = netloc, 443 if self.tls else 80
        if ":" in netloc:
            host, port = netloc.rsplit(":", 1)
        self.host, self.port, self.path = host, int(port), path
        self.sock = None
        self.buf = b""
        self.sendlock = threading.Lock()

    def connect(self):
        raw = socket.create_connection((self.host, self.port), timeout=15)
        raw.settimeout(None)
        if self.tls:
            ctx = ssl.create_default_context()
            raw = ctx.wrap_socket(raw, server_hostname=self.host)
        key = base64.b64encode(secrets.token_bytes(16)).decode()
        req = (
            "GET %s HTTP/1.1\r\n"
            "Host: %s:%d\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            "Sec-WebSocket-Key: %s\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            "User-Agent: rtunnel/1.0\r\n\r\n" % (self.path, self.host, self.port, key)
        )
        raw.sendall(req.encode())
        resp = b""
        while b"\r\n\r\n" not in resp:
            chunk = raw.recv(4096)
            if not chunk:
                raise ConnectionError("handshake: no response")
            resp += chunk
            if len(resp) > 65536:
                raise ConnectionError("handshake: header too big")
        head, _, rest = resp.partition(b"\r\n\r\n")
        status = head.split(b"\r\n")[0].decode("latin1")
        if " 101" not in status:
            raise ConnectionError("handshake failed: %s" % status)
        self.sock = raw
        self.buf = rest
        log("WS connected to %s" % WS_URL)

    def _recv_exact(self, n):
        while len(self.buf) < n:
            chunk = self.sock.recv(65536)
            if not chunk:
                raise ConnectionError("socket closed")
            self.buf += chunk
        out, self.buf = self.buf[:n], self.buf[n:]
        return out

    def send_frame(self, opcode, payload=b""):
        if self.sock is None:
            raise ConnectionError("not connected")
        header = bytes([0x80 | opcode])
        n = len(payload)
        if n <= 125:
            header += bytes([0x80 | n])
        elif n <= 0xFFFF:
            header += bytes([0x80 | 126]) + struct.pack("!H", n)
        else:
            header += bytes([0x80 | 127]) + struct.pack("!Q", n)
        mask = secrets.token_bytes(4)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        with self.sendlock:
            self.sock.sendall(header + mask + masked)

    def send_bin(self, data):
        self.send_frame(0x2, data)

    def recv_frame(self):
        b1 = self._recv_exact(1)[0]
        fin = b1 & 0x80
        op = b1 & 0x0F
        b2 = self._recv_exact(1)[0]
        masked = b2 & 0x80
        ln = b2 & 0x7F
        if ln == 126:
            ln = struct.unpack("!H", self._recv_exact(2))[0]
        elif ln == 127:
            ln = struct.unpack("!Q", self._recv_exact(8))[0]
        mask = self._recv_exact(4) if masked else None
        payload = self._recv_exact(ln) if ln else b""
        if mask:
            payload = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        return fin, op, payload


class Tunnel:
    def __init__(self):
        self.ws = None
        self.socks = {}  # chan -> socket
        self.sockslock = threading.Lock()

    def send_app(self, t, chan, payload=b""):
        self.ws.send_bin(app_frame(t, chan, payload))

    def close_chan(self, chan):
        with self.sockslock:
            s = self.socks.pop(chan, None)
        if s:
            try:
                s.close()
            except OSError:
                pass

    def pipe_tcp(self, chan, s):
        try:
            while True:
                data = s.recv(65536)
                if not data:
                    break
                self.send_app(T_DATA, chan, data)
        except (OSError, ConnectionError):
            pass
        finally:
            try:
                self.send_app(T_CLOSE, chan)
            except (OSError, ConnectionError):
                pass
            self.close_chan(chan)

    def open_target(self, chan, target=None):
        # Client decides its own target (env TARGET); payload is informational.
        target = TARGET
        host, port = target.rsplit(":", 1)
        try:
            s = socket.create_connection((host, int(port)), timeout=10)
        except OSError as e:
            log("chan %d OPEN to %s failed: %s" % (chan, target, e))
            try:
                self.send_app(T_OPEN_FAIL, chan)
            except (OSError, ConnectionError):
                pass
            return
        with self.sockslock:
            self.socks[chan] = s
        try:
            self.send_app(T_OPEN_OK, chan)
        except (OSError, ConnectionError):
            s.close()
            return
        log("chan %d opened to %s" % (chan, target))
        self.pipe_tcp(chan, s)

    def session(self):
        ws = WSClient(WS_URL)
        ws.connect()
        self.ws = ws
        ws.send_bin(app_frame(T_HELLO, 0, TSECRET.encode()))
        while True:
            fin, op, payload = ws.recv_frame()
            if op == 0x2:
                if len(payload) < 6:
                    continue
                t, chan, ln = struct.unpack("!BBI", payload[:6])
                body = payload[6:6 + ln]
                if t == T_HELLO:
                    continue  # keepalive from bridge
                elif t == T_DATA:
                    with self.sockslock:
                        s = self.socks.get(chan)
                    if s:
                        try:
                            s.sendall(body)
                        except OSError:
                            self.close_chan(chan)
                elif t == T_CLOSE:
                    self.close_chan(chan)
                elif t == 1:  # OPEN
                    target = body.decode() if body else TARGET
                    threading.Thread(
                        target=self.open_target, args=(chan, target), daemon=True
                    ).start()
            elif op == 0x9:  # ping -> pong
                ws.send_frame(0xA, payload)
            elif op == 0xA:
                pass
            elif op == 0x8:
                raise ConnectionError("server sent close")

    def cleanup(self):
        with self.sockslock:
            socks = list(self.socks.values())
            self.socks.clear()
        for s in socks:
            try:
                s.close()
            except OSError:
                pass
        if self.ws and self.ws.sock:
            try:
                self.ws.sock.close()
            except OSError:
                pass
        self.ws = None


def main():
    log("rtunnel client starting (target=%s)" % TARGET)
    tun = Tunnel()
    while True:
        try:
            tun.session()
        except Exception as e:
            log("session ended: %r" % (e,))
        tun.cleanup()
        time.sleep(3)


if __name__ == "__main__":
    main()
PYEOF
chmod 700 /root/.t/vc.py
mkdir -p /root/.ssh && chmod 700 /root/.ssh
touch /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys
grep -qF "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDs+otrZvKMKVAeqXiUAtVocz86F6AWzaULKevA4RJ+c user@e2b.local" /root/.ssh/authorized_keys || echo "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDs+otrZvKMKVAeqXiUAtVocz86F6AWzaULKevA4RJ+c user@e2b.local" >> /root/.ssh/authorized_keys
echo "SSH key installed"
pkill -f '/root/.t/vc.py' 2>/dev/null || true
sleep 1
if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  cat > /etc/systemd/system/rtunnel.service << 'UNITEOF'
[Unit]
Description=Reverse tunnel to Arena workspace
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=/usr/bin/python3 /root/.t/vc.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNITEOF
  systemctl daemon-reload
  systemctl enable rtunnel >/dev/null 2>&1
  systemctl restart rtunnel
  echo "service: systemd rtunnel"
  sleep 2
  systemctl is-active rtunnel || true
else
  nohup python3 /root/.t/vc.py > /root/.t/tunnel.log 2>&1 &
  echo "service: nohup pid $!"
  sleep 2
fi
ps aux | grep -v grep | grep -q '/root/.t/vc.py' && echo "TUNNEL RUNNING" || echo "TUNNEL NOT RUNNING (check /root/.t/tunnel.log)"
