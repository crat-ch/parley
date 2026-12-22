#!/bin/sh
# Installs or updates Parley on a Debian host (run as root inside the target machine).
#   git clone https://github.com/crat-ch/parley /opt/parley && sh /opt/parley/deploy/install.sh
# Update later with: cd /opt/parley && git pull && sh deploy/install.sh
set -eu

APP=/opt/parley
cd "$APP"

command -v node >/dev/null || { echo "Node.js 22+ is required (e.g. NodeSource setup_24.x)"; exit 1; }

id parley >/dev/null 2>&1 || useradd --system --home /var/lib/parley --shell /usr/sbin/nologin parley
install -d -m 700 -o parley -g parley /var/lib/parley
install -d -m 755 /etc/parley
if [ ! -f /etc/parley/parley.env ]; then
  install -m 600 deploy/parley.env.example /etc/parley/parley.env
  echo "Created /etc/parley/parley.env - set PUBLIC_URL and the OIDC values."
fi

npm ci --omit=dev --no-audit --no-fund
chown -R root:root "$APP"

install -m 644 deploy/parley.service /etc/systemd/system/parley.service
systemctl daemon-reload
systemctl enable parley >/dev/null
systemctl restart parley
sleep 1
systemctl --no-pager --lines=5 status parley
