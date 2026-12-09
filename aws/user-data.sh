#!/bin/bash
#
# CivicConnect EC2 first-boot script.
#
# Placeholders are replaced by aws/deploy.ps1 before launch.
# Everything is logged to /var/log/civicconnect-boot.log.
#
set -euo pipefail

exec > >(tee -a /var/log/civicconnect-boot.log) 2>&1

echo "=== CivicConnect bootstrap started at $(date -u) ==="

APP_DIR="/opt/civicconnect"
APP_USER="ec2-user"
BUCKET="__BUCKET__"
REGION="__REGION__"
PUBLIC_HOST="__PUBLIC_HOST__"
DB_NAME="__DB_NAME__"
DB_USER="__DB_USER__"
DB_PASSWORD="__DB_PASSWORD__"
LOAD_INITIAL_DATA="__LOAD_INITIAL_DATA__"

mkdir -p "$APP_DIR"
trap 'echo "BOOTSTRAP FAILED at line $LINENO" | tee "$APP_DIR/.boot-failed"' ERR

echo "--- Installing system packages ---"
dnf -y install \
  python3.11 python3.11-pip python3.11-devel gcc make \
  postgresql15-server postgresql15 \
  nginx tar gzip curl policycoreutils-python-utils

echo "--- Installing Node.js 22 ---"
dnf -y install nodejs22 nodejs22-npm || dnf -y install nodejs22

if ! command -v node >/dev/null 2>&1; then
  for candidate in /usr/bin/node-22 /usr/bin/nodejs-22 /usr/bin/node22; do
    if [ -x "$candidate" ]; then
      ln -sf "$candidate" /usr/bin/node
      break
    fi
  done
fi

if ! command -v node >/dev/null 2>&1; then
  echo "AL2023 node package did not provide /usr/bin/node; falling back to NodeSource."
  curl -fsSL https://rpm.nodesource.com/setup_22.x | bash -
  dnf -y install nodejs
fi

node --version
npm --version

echo "--- Configuring swap (helps the Next.js build on 1 GB instances) ---"
if [ ! -f /swapfile ]; then
  dd if=/dev/zero of=/swapfile bs=1M count=2048 status=none
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "--- Configuring PostgreSQL ---"
if command -v postgresql-setup >/dev/null 2>&1; then
  postgresql-setup --initdb || true
elif command -v postgresql-15-setup >/dev/null 2>&1; then
  postgresql-15-setup --initdb || true
elif [ ! -f /var/lib/pgsql/data/PG_VERSION ]; then
  install -d -o postgres -g postgres /var/lib/pgsql/data
  sudo -u postgres "$(command -v initdb)" -D /var/lib/pgsql/data
fi

systemctl enable --now postgresql

PGDATA=/var/lib/pgsql/data
if [ -f "$PGDATA/pg_hba.conf" ]; then
  sed -ri "s|^(host[[:space:]]+all[[:space:]]+all[[:space:]]+127\.0\.0\.1/32[[:space:]]+).*|\1scram-sha-256|" "$PGDATA/pg_hba.conf"
  sed -ri "s|^(host[[:space:]]+all[[:space:]]+all[[:space:]]+::1/128[[:space:]]+).*|\1scram-sha-256|" "$PGDATA/pg_hba.conf"
fi
systemctl restart postgresql

if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='$DB_USER'" | grep -q 1; then
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE ROLE $DB_USER LOGIN PASSWORD '$DB_PASSWORD';"
else
  sudo -u postgres psql -v ON_ERROR_STOP=1 -c "ALTER ROLE $DB_USER WITH LOGIN PASSWORD '$DB_PASSWORD';"
fi

if ! sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='$DB_NAME'" | grep -q 1; then
  sudo -u postgres createdb -O "$DB_USER" "$DB_NAME"
fi

PGPASSWORD="$DB_PASSWORD" psql -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" -tAc "SELECT 1" >/dev/null
echo "PostgreSQL is ready."

echo "--- Downloading application bundle ---"
curl -fsSL '__BUNDLE_URL__' -o /tmp/civicconnect-app.tar.gz
tar -xzf /tmp/civicconnect-app.tar.gz -C "$APP_DIR"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo "--- Writing backend configuration ---"
cat > "$APP_DIR/backend/.env" <<'ENVFILE'
DJANGO_DEBUG=False
DJANGO_SECRET_KEY=__DJANGO_SECRET__
DJANGO_ALLOWED_HOSTS=__PUBLIC_HOST__,localhost,127.0.0.1
CSRF_TRUSTED_ORIGINS=http://__PUBLIC_HOST__
CORS_ALLOWED_ORIGINS=http://__PUBLIC_HOST__
DATABASE_URL=postgres://__DB_USER__:__DB_PASSWORD__@127.0.0.1:5432/__DB_NAME__
DB_SSL_REQUIRE=False
SESSION_COOKIE_SECURE=False
CSRF_COOKIE_SECURE=False
SECURE_SSL_REDIRECT=False
DJANGO_SUPERUSER_USERNAME=__ADMIN_USERNAME__
DJANGO_SUPERUSER_EMAIL=__ADMIN_EMAIL__
DJANGO_SUPERUSER_PASSWORD=__ADMIN_PASSWORD__
AWS_STORAGE_BUCKET_NAME=__BUCKET__
AWS_S3_REGION_NAME=__REGION__
AWS_LOCATION=media
AWS_QUERYSTRING_AUTH=False
AWS_S3_FILE_OVERWRITE=False
DEFAULT_FROM_EMAIL=noreply@civicconnect.local
CONTACT_EMAIL=noreply@civicconnect.local
LOAD_INITIAL_DATA=__LOAD_INITIAL_DATA__
ENVFILE
chown "$APP_USER:$APP_USER" "$APP_DIR/backend/.env"
chmod 600 "$APP_DIR/backend/.env"

echo "--- Installing Python dependencies ---"
/usr/bin/python3.11 -m venv "$APP_DIR/venv"
"$APP_DIR/venv/bin/pip" install --upgrade pip wheel
"$APP_DIR/venv/bin/pip" install -r "$APP_DIR/backend/requirements.txt"

echo "--- Running Django migrations and setup ---"
sudo -u "$APP_USER" bash -c 'set -a; . /opt/civicconnect/backend/.env; set +a; cd /opt/civicconnect/backend && /opt/civicconnect/venv/bin/python manage.py migrate --noinput'
sudo -u "$APP_USER" bash -c 'set -a; . /opt/civicconnect/backend/.env; set +a; cd /opt/civicconnect/backend && /opt/civicconnect/venv/bin/python manage.py collectstatic --noinput'

if [ "$LOAD_INITIAL_DATA" = "true" ] \
   && [ ! -f "$APP_DIR/.initial_data_loaded" ] \
   && [ -f "$APP_DIR/backend/fixtures/initial_data.json" ]; then
  echo "Loading initial fixture data ..."
  sudo -u "$APP_USER" bash -c 'set -a; . /opt/civicconnect/backend/.env; set +a; cd /opt/civicconnect/backend && /opt/civicconnect/venv/bin/python manage.py loaddata initial_data.json'
  touch "$APP_DIR/.initial_data_loaded"
fi

sudo -u "$APP_USER" bash -c 'set -a; . /opt/civicconnect/backend/.env; set +a; cd /opt/civicconnect/backend && /opt/civicconnect/venv/bin/python manage.py ensure_admin'

echo "--- Building the frontend ---"
cat > "$APP_DIR/frontend/.env.production" <<'ENVFILE'
NEXT_PUBLIC_API_URL=http://__PUBLIC_HOST__/api
NEXT_TELEMETRY_DISABLED=1
ENVFILE
chown "$APP_USER:$APP_USER" "$APP_DIR/frontend/.env.production"
sudo -u "$APP_USER" bash -lc 'export NODE_OPTIONS=--max-old-space-size=1536; cd /opt/civicconnect/frontend && npm ci --include=dev --no-audit --no-fund && npm run build'

echo "--- Creating systemd services ---"
cat > /etc/systemd/system/civicconnect-backend.service <<'UNIT'
[Unit]
Description=CivicConnect Django API
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=ec2-user
Group=ec2-user
WorkingDirectory=/opt/civicconnect/backend
EnvironmentFile=/opt/civicconnect/backend/.env
ExecStart=/opt/civicconnect/venv/bin/gunicorn config.wsgi:application --bind 127.0.0.1:8000 --workers 2 --timeout 120 --access-logfile - --error-logfile -
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

cat > /etc/systemd/system/civicconnect-frontend.service <<'UNIT'
[Unit]
Description=CivicConnect Next.js frontend
After=network-online.target

[Service]
Type=simple
User=ec2-user
Group=ec2-user
WorkingDirectory=/opt/civicconnect/frontend
Environment=NODE_ENV=production
Environment=NEXT_TELEMETRY_DISABLED=1
ExecStart=/usr/bin/npm start -- -H 127.0.0.1 -p 3000
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

echo "--- Configuring nginx ---"
cat > /etc/nginx/nginx.conf <<'NGINX'
user nginx;
worker_processes auto;
error_log /var/log/nginx/error.log notice;
pid /run/nginx.pid;

events {
    worker_connections 1024;
}

http {
    include /etc/nginx/mime.types;
    default_type application/octet-stream;
    sendfile on;
    keepalive_timeout 65;
    server_tokens off;
    include /etc/nginx/conf.d/*.conf;
}
NGINX

rm -f /etc/nginx/conf.d/default.conf
cat > /etc/nginx/conf.d/civicconnect.conf <<'NGINX'
server {
    listen 80 default_server;
    server_name _;
    client_max_body_size 25m;

    location /api/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host __PUBLIC_HOST__;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;
    }

    location /admin/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host __PUBLIC_HOST__;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location /static/ {
        alias /opt/civicconnect/backend/staticfiles/;
        access_log off;
        expires 7d;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
    }
}
NGINX

setsebool -P httpd_can_network_connect 1 || true
chcon -R -t httpd_sys_content_t "$APP_DIR/backend/staticfiles" || true
nginx -t

echo "--- Starting services ---"
systemctl daemon-reload
systemctl enable civicconnect-backend civicconnect-frontend nginx
systemctl restart civicconnect-backend civicconnect-frontend
systemctl restart nginx

echo "--- Waiting for the API health check ---"
HEALTHY="false"
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1/api/health/" >/tmp/health.json 2>/dev/null; then
    HEALTHY="true"
    break
  fi
  sleep 5
done

if [ "$HEALTHY" != "true" ]; then
  echo "Health check failed; recent service logs:"
  journalctl -u civicconnect-backend --no-pager -n 80 || true
  journalctl -u civicconnect-frontend --no-pager -n 80 || true
  journalctl -u nginx --no-pager -n 40 || true
  echo "BOOTSTRAP FAILED during health check" | tee "$APP_DIR/.boot-failed"
  exit 1
fi

cat /tmp/health.json
echo
echo "=== CivicConnect bootstrap finished at $(date -u) ==="
echo "ok $(date -u)" > "$APP_DIR/.deploy-complete"
