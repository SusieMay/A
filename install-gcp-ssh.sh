#!/bin/sh
set -eu

if [ "$(id -u)" -ne 0 ]; then
  echo "Uruchom jako root: sudo ./install-gcp-ssh.sh" >&2
  exit 1
fi

install -d -m 0755 -o spyridon -g spyridon /opt/gcp-ssh
install -d -m 0700 -o spyridon -g spyridon /etc/gcp-ssh

apt-get update
apt-get install -y python3 python3-venv openssh-client

sudo -u spyridon python3 -m venv /opt/gcp-ssh/venv
sudo -u spyridon /opt/gcp-ssh/venv/bin/pip install --disable-pip-version-check asyncssh websockets

install -m 0755 ssh-gateway.py /opt/gcp-ssh/ssh-gateway.py
install -m 0644 gcp-ssh.service /etc/systemd/system/gcp-ssh.service

if [ ! -f /etc/gcp-ssh/ssh_key ]; then
  sudo -u spyridon ssh-keygen -t ed25519 -N '' -f /etc/gcp-ssh/ssh_key
  ssh-keyscan -H 127.0.0.1 2>/dev/null > /etc/gcp-ssh/known_hosts || true
fi
chown spyridon:spyridon /etc/gcp-ssh/ssh_key /etc/gcp-ssh/ssh_key.pub
chmod 0600 /etc/gcp-ssh/ssh_key
chmod 0644 /etc/gcp-ssh/ssh_key.pub

if [ ! -f /etc/gcp-ssh/token ]; then
  openssl rand -hex 32 > /etc/gcp-ssh/token
fi
chown spyridon:spyridon /etc/gcp-ssh/token
chmod 0600 /etc/gcp-ssh/token

ssh_host_key="$(cat /etc/gcp-ssh/ssh_key.pub)"
if [ -r /home/spyridon/.ssh/authorized_keys ]; then
  grep -Fqx "$ssh_host_key" /home/spyridon/.ssh/authorized_keys || echo "$ssh_host_key" >> /home/spyridon/.ssh/authorized_keys
else
  install -d -m 0700 -o spyridon -g spyridon /home/spyridon/.ssh
  echo "$ssh_host_key" > /home/spyridon/.ssh/authorized_keys
fi
chown spyridon:spyridon /home/spyridon/.ssh/authorized_keys
chmod 0600 /home/spyridon/.ssh/authorized_keys

systemctl daemon-reload
systemctl enable --now gcp-ssh.service
systemctl restart gcp-ssh.service

cat <<'CADDY'
Dodaj w odpowiednim bloku Caddy dla 35.209.202.158.sslip.io:

handle_path /ssh {
    reverse_proxy 127.0.0.1:8022
}
CADDY

printf '\nToken WebSocket (wklej go do CMD):\n'
cat /etc/gcp-ssh/token
