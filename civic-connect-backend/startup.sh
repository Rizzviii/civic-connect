#!/usr/bin/env bash
set -euo pipefail

python -m pip install --no-cache-dir -r requirements.txt

python manage.py migrate --noinput
python manage.py collectstatic --noinput

# Optional one-time import of the local SQLite data bundled in fixtures/.
if [ "${LOAD_INITIAL_DATA:-false}" = "true" ] && [ ! -f "/home/data/.initial_data_loaded" ]; then
  mkdir -p /home/data
  if python manage.py loaddata initial_data.json; then
    touch /home/data/.initial_data_loaded
  fi
fi

# Optional: create or promote the first admin user from App Service settings.
python manage.py ensure_admin

exec gunicorn config.wsgi:application \
  --bind "0.0.0.0:8000" \
  --workers "${GUNICORN_WORKERS:-2}" \
  --timeout "${GUNICORN_TIMEOUT:-120}" \
  --access-logfile - \
  --error-logfile -
