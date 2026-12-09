#!/usr/bin/env bash
# Store DJANGO_SECRET_KEY and DATABASE_URL in Secrets Manager.
# The RDS master password is read from the RDS-managed secret and is never
# written to disk or printed.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$SCRIPT_DIR/config.sh"

if [ -z "${RDS_ENDPOINT:-}" ]; then
  RDS_ENDPOINT="$(aws rds describe-db-instances --region "$AWS_REGION" \
    --db-instance-identifier "$DB_INSTANCE_ID" \
    --query 'DBInstances[0].Endpoint.Address' --output text)"
fi
if [ -z "${RDS_PORT:-}" ] || [ "$RDS_PORT" = "None" ]; then
  RDS_PORT="$(aws rds describe-db-instances --region "$AWS_REGION" \
    --db-instance-identifier "$DB_INSTANCE_ID" \
    --query 'DBInstances[0].Endpoint.Port' --output text)"
fi
if [ -z "${RDS_MASTER_SECRET_ARN:-}" ] || [ "$RDS_MASTER_SECRET_ARN" = "None" ]; then
  RDS_MASTER_SECRET_ARN="$(aws rds describe-db-instances --region "$AWS_REGION" \
    --db-instance-identifier "$DB_INSTANCE_ID" \
    --query 'DBInstances[0].MasterUserSecret.SecretArn' --output text)"
fi
if [ -z "$RDS_ENDPOINT" ] || [ "$RDS_ENDPOINT" = "None" ]; then
  echo "RDS endpoint not found. Run ./03-rds.sh first." >&2
  exit 1
fi

put_secret() {
  local name="$1" value="$2" description="$3"
  if aws secretsmanager describe-secret --region "$AWS_REGION" --secret-id "$name" >/dev/null 2>&1; then
    echo "Updating secret: $name"
    aws secretsmanager put-secret-value \
      --region "$AWS_REGION" \
      --secret-id "$name" \
      --secret-string "$value" >/dev/null
  else
    echo "Creating secret: $name"
    aws secretsmanager create-secret \
      --region "$AWS_REGION" \
      --name "$name" \
      --description "$description" \
      --secret-string "$value" \
      --tags Key=Project,Value=civicconnect >/dev/null
  fi
}

echo "Generating DJANGO_SECRET_KEY ..."
DJANGO_SECRET_KEY="$(python -c 'import secrets; print(secrets.token_urlsafe(64))')"
put_secret "$DJANGO_SECRET_NAME" "$DJANGO_SECRET_KEY" "CivicConnect Django secret key"

if [ -z "${RDS_MASTER_SECRET_ARN:-}" ] || [ "$RDS_MASTER_SECRET_ARN" = "None" ]; then
  if [ -z "${DB_PASSWORD:-}" ]; then
    echo "No RDS-managed master secret and DB_PASSWORD is not set." >&2
    echo "Either enable --manage-master-user-password or export DB_PASSWORD." >&2
    exit 1
  fi
  DB_USER="$DB_USERNAME"
  DB_PASS="$DB_PASSWORD"
else
  echo "Reading the RDS-managed master password ..."
  MASTER_JSON="$(aws secretsmanager get-secret-value \
    --region "$AWS_REGION" \
    --secret-id "$RDS_MASTER_SECRET_ARN" \
    --query SecretString --output text)"
  DB_USER="$(python -c 'import json,sys; print(json.loads(sys.argv[1])["username"])' "$MASTER_JSON")"
  DB_PASS="$(python -c 'import json,sys; print(json.loads(sys.argv[1])["password"])' "$MASTER_JSON")"
fi

ENCODED_PASS="$(python -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' "$DB_PASS")"
DATABASE_URL="postgresql://${DB_USER}:${ENCODED_PASS}@${RDS_ENDPOINT}:${RDS_PORT}/${DB_NAME}?sslmode=require"
put_secret "$DATABASE_SECRET_NAME" "$DATABASE_URL" "CivicConnect RDS connection URL"

DJANGO_SECRET_ARN="$(aws secretsmanager describe-secret --region "$AWS_REGION" \
  --secret-id "$DJANGO_SECRET_NAME" --query ARN --output text)"
DATABASE_SECRET_ARN="$(aws secretsmanager describe-secret --region "$AWS_REGION" \
  --secret-id "$DATABASE_SECRET_NAME" --query ARN --output text)"

set_state DJANGO_SECRET_ARN "$DJANGO_SECRET_ARN"
set_state DATABASE_SECRET_ARN "$DATABASE_SECRET_ARN"

cat <<EOF

Secrets are ready (values are not printed):
  DJANGO_SECRET_KEY: $DJANGO_SECRET_ARN
  DATABASE_URL:      $DATABASE_SECRET_ARN

DATABASE_URL points at $RDS_ENDPOINT:$RDS_PORT/$DB_NAME with sslmode=require.
EOF
