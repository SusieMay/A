#!/bin/sh
# Usage: sudo ALLOWED_EMAIL=you@example.com ./install-gcp-ssh.sh
set -eu

SUPABASE_URL="https://swrpjlcnkrkzbwrmezwf.supabase.co"
CADDYFILE=/etc/caddy/Caddyfile
SCRIPT_DIR=$(dirname -- "$0")

if [ "$(id -u)" -ne 0 ] || [ -z "${SUDO_USER:-}" ] || [ "$SUDO_USER" = root ]; then
  echo "Uruchom jako zwykły użytkownik: sudo ./install-gcp-ssh.sh" >&2
  exit 1
fi
TARGET_USER=$SUDO_USER
TARGET_GROUP=$(id -gn "$TARGET_USER")

ALLOWED_EMAIL=${ALLOWED_EMAIL:-}
if [ -z "$ALLOWED_EMAIL" ]; then
  printf 'E-mail konta Supabase z dostępem: ' >&2
  read -r ALLOWED_EMAIL
fi
if [ -z "$ALLOWED_EMAIL" ]; then
  echo "Brak e-maila." >&2
  exit 1
fi

# Remove files of the previous loopback-SSH design.
systemctl disable --now gcp-ssh.service 2>/dev/null || true
AUTH_KEYS="$(getent passwd "$TARGET_USER" | cut -d: -f6)/.ssh/authorized_keys"
if [ -f /etc/gcp-ssh/ssh_key.pub ] && [ -f "$AUTH_KEYS" ]; then
  grep -vFx -- "$(cat /etc/gcp-ssh/ssh_key.pub)" "$AUTH_KEYS" > "$AUTH_KEYS.tmp" || true
  mv "$AUTH_KEYS.tmp" "$AUTH_KEYS"
  chown "$TARGET_USER:$TARGET_GROUP" "$AUTH_KEYS"
  chmod 600 "$AUTH_KEYS"
fi
rm -rf /opt/gcp-ssh
rm -f /etc/gcp-ssh/ssh_key /etc/gcp-ssh/ssh_key.pub /etc/gcp-ssh/known_hosts /etc/gcp-ssh/token

apt-get update
apt-get install -y python3-websockets python3-jwt python3-cryptography curl
apt-get clean

install -d -m 0755 /opt/gcp-ssh /etc/gcp-ssh
install -m 0644 "$SCRIPT_DIR/ssh-gateway.py" /opt/gcp-ssh/ssh-gateway.py
printf 'GCP_SSH_ALLOWED_EMAIL=%s\nSUPABASE_URL=%s\n' "$ALLOWED_EMAIL" "$SUPABASE_URL" > /etc/gcp-ssh/env
chmod 0644 /etc/gcp-ssh/env

if curl -fsS --max-time 20 -o /etc/gcp-ssh/jwks.json.new "$SUPABASE_URL/auth/v1/.well-known/jwks.json"; then
  mv /etc/gcp-ssh/jwks.json.new /etc/gcp-ssh/jwks.json
else
  rm -f /etc/gcp-ssh/jwks.json.new
  if [ ! -f /etc/gcp-ssh/jwks.json ]; then
    echo "Nie udało się pobrać kluczy Supabase (JWKS)." >&2
    exit 1
  fi
  echo "Uwaga: nie pobrano JWKS, zostaje poprzedni plik." >&2
fi
chmod 0644 /etc/gcp-ssh/jwks.json

cat > /etc/systemd/system/gcp-ssh.service <<EOF
[Unit]
Description=Browser terminal gateway
After=network-online.target
Wants=network-online.target

[Service]
User=$TARGET_USER
Group=$TARGET_GROUP
EnvironmentFile=/etc/gcp-ssh/env
ExecStart=/usr/bin/python3 /opt/gcp-ssh/ssh-gateway.py
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable gcp-ssh.service
systemctl restart gcp-ssh.service

ADDR=$(ip -6 -o addr show scope global | awk '{print $4}' | cut -d/ -f1 | head -n 1)
if [ -z "$ADDR" ]; then
  echo "Brak globalnego adresu IPv6 na tej VM." >&2
  exit 1
fi
HOST=$(python3 -c 'import ipaddress, sys; print(ipaddress.IPv6Address(sys.argv[1]).compressed.replace(":", "-") + ".sslip.io")' "$ADDR")

if ! grep -qF "$HOST" "$CADDYFILE"; then
  cp -p "$CADDYFILE" "$CADDYFILE.before-gcp-ssh"
  printf '\n%s {\n    handle /ssh {\n        reverse_proxy 127.0.0.1:8022\n    }\n}\n' "$HOST" >> "$CADDYFILE"
  if ! caddy validate --config "$CADDYFILE" >/dev/null 2>&1; then
    cp -p "$CADDYFILE.before-gcp-ssh" "$CADDYFILE"
    echo "Caddy odrzucił konfigurację, przywrócono poprzednią wersję." >&2
    exit 1
  fi
  systemctl reload caddy
fi
echo "Endpoint dla CMD: wss://$HOST/ssh"
