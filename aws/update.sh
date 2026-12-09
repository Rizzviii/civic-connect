#!/bin/bash
#
# CivicConnect in-place update. Executed on the instance by aws/update.ps1
# through SSM. The application bundle URL is replaced before upload.
#
set -euo pipefail

exec > >(tee -a /var/log/civicconnect-update.log) 2>&1

echo "=== CivicConnect update started at $(date -u) ==="

curl -fsSL '__BUNDLE_URL__' -o /tmp/civicconnect-app.tar.gz
tar -xzf /tmp/civicconnect-app.tar.gz -C /opt/civicconnect
chown -R ec2-user:ec2-user /opt/civicconnect/backend /opt/civicconnect/frontend

/opt/civicconnect/venv/bin/pip install -r /opt/civicconnect/backend/requirements.txt

sudo -u ec2-user bash -c 'set -a; . /opt/civicconnect/backend/.env; set +a; cd /opt/civicconnect/backend && /opt/civicconnect/venv/bin/python manage.py migrate --noinput'
sudo -u ec2-user bash -c 'set -a; . /opt/civicconnect/backend/.env; set +a; cd /opt/civicconnect/backend && /opt/civicconnect/venv/bin/python manage.py collectstatic --noinput'
sudo -u ec2-user bash -c 'set -a; . /opt/civicconnect/backend/.env; set +a; cd /opt/civicconnect/backend && /opt/civicconnect/venv/bin/python manage.py ensure_admin'

sudo -u ec2-user bash -lc 'export NODE_OPTIONS=--max-old-space-size=1536; cd /opt/civicconnect/frontend && npm ci --include=dev --no-audit --no-fund && npm run build'

systemctl restart civicconnect-backend civicconnect-frontend nginx

for _ in $(seq 1 60); do
  if curl -fsS http://127.0.0.1/api/health/; then
    echo
    echo "=== CivicConnect update finished at $(date -u) ==="
    exit 0
  fi
  sleep 5
done

echo "Health check failed after update."
journalctl -u civicconnect-backend --no-pager -n 80 || true
journalctl -u civicconnect-frontend --no-pager -n 80 || true
exit 1
