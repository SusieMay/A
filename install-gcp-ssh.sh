#!/bin/sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo "Uruchom jako root: sudo ./install-gcp-ssh.sh" >&2
  exit 1
fi

GCP_SSH_USER="${SUDO_USER:-$(id -un)}"
if [ "$GCP_SSH_USER" = "root" ] || [ -z "$GCP_SSH_USER" ]; then
  echo "Nie udało się ustalić użytkownika VM. Uruchom przez: sudo -u $USER ./install-gcp-ssh.sh" >&2
  exit 1
fi
GCP_SSH_HOME=$(getent passwd "$GCP_SSH_USER" | cut -d: -f6)

install -d -m 0755 -o "$GCP_SSH_USER" -g "$GCP_SSH_USER" /opt/gcp-ssh
install -d -m 0700 -o "$GCP_SSH_USER" -g "$GCP_SSH_USER" /etc/gcp-ssh

apt-get update
apt-get install -y python3 python3-venv openssh-client

sudo -u "$GCP_SSH_USER" python3 -m venv /opt/gcp-ssh/venv
sudo -u "$GCP_SSH_USER" /opt/gcp-ssh/venv/bin/pip install --disable-pip-version-check asyncssh websockets

SUPABASE_URL="https://swrpjlcnkrkzbwrmezwf.supabase.co"
SUPABASE_ANON_KEY="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN3cnBqbGNua3JremJ3cm1lendmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc1NTA3ODAsImV4cCI6MjA5MzEyNjc4MH0.SLf1LNn2NLmo8l0mldUBukiMnGLR7e_hgdN7X4AwDe0"
GCP_SSH_ALLOWED_EMAIL="kristoflach@gmail.com"

install -m 0755 ssh-gateway.py /opt/gcp-ssh/ssh-gateway.py
sed -e "s|__GCP_SSH_USER__|$GCP_SSH_USER|g" \
    -e "s|__SUPABASE_URL__|$SUPABASE_URL|g" \
    -e "s|__SUPABASE_ANON_KEY__|$SUPABASE_ANON_KEY|g" \
    -e "s|__GCP_SSH_ALLOWED_EMAIL__|$GCP_SSH_ALLOWED_EMAIL|g" \
    gcp-ssh.service > /etc/systemd/system/gcp-ssh.service
chmod 0644 /etc/systemd/system/gcp-ssh.service

if [ ! -f /etc/gcp-ssh/ssh_key ]; then
  sudo -u "$GCP_SSH_USER" ssh-keygen -t ed25519 -N '' -f /etc/gcp-ssh/ssh_key
  ssh-keyscan -H 127.0.0.1 2>/dev/null > /etc/gcp-ssh/known_hosts || true
fi
chown "$GCP_SSH_USER:$GCP_SSH_USER" /etc/gcp-ssh/ssh_key /etc/gcp-ssh/ssh_key.pub
chmod 0600 /etc/gcp-ssh/ssh_key
chmod 0644 /etc/gcp-ssh/ssh_key.pub

ssh_host_key="$(cat /etc/gcp-ssh/ssh_key.pub)"
AUTHORIZED_KEYS="$GCP_SSH_HOME/.ssh/authorized_keys"
if [ -r "$AUTHORIZED_KEYS" ]; then
  grep -Fqx "$ssh_host_key" "$AUTHORIZED_KEYS" || echo "$ssh_host_key" >> "$AUTHORIZED_KEYS"
else
  install -d -m 0700 -o "$GCP_SSH_USER" -g "$GCP_SSH_USER" "$GCP_SSH_HOME/.ssh"
  echo "$ssh_host_key" > "$AUTHORIZED_KEYS"
fi
chown "$GCP_SSH_USER:$GCP_SSH_USER" "$AUTHORIZED_KEYS"
chmod 0600 "$AUTHORIZED_KEYS"

if ! sudo -u "$GCP_SSH_USER" ssh -F /dev/null -i /etc/gcp-ssh/ssh_key \
  -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=no \
  127.0.0.1 true; then
  echo "Błąd: klucz /etc/gcp-ssh/ssh_key nie jest zaakceptowany przez lokalny SSH." >&2
  echo "Sprawdź: sudo tail -n 50 /var/log/auth.log" >&2
  exit 1
fi

systemctl daemon-reload
systemctl enable --now gcp-ssh.service
systemctl restart gcp-ssh.service

cat <<'CADDY'
Dodaj w odpowiednim bloku Caddy dla 35.209.202.158.sslip.io:

handle_path /ssh {
    reverse_proxy 127.0.0.1:8022
}
CADDY
