#!/usr/bin/env bash
# Delete everything created by this deployment, in reverse dependency order.
#
# Usage:
#   ./teardown.sh            # prompts before each destructive step
#   ./teardown.sh --yes      # no prompts (still prints every command)
#   ./teardown.sh --keep-data # leaves RDS and S3 in place
#
# This script never deletes IAM users/policies it did not create, and it never
# deletes a bucket that contains objects unless you pass --force-bucket.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$SCRIPT_DIR/config.sh"

ASSUME_YES="false"
KEEP_DATA="false"
FORCE_BUCKET="false"
for arg in "$@"; do
  case "$arg" in
    --yes|-y) ASSUME_YES="true" ;;
    --keep-data) KEEP_DATA="true" ;;
    --force-bucket) FORCE_BUCKET="true" ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

confirm() {
  local prompt="$1"
  if [ "$ASSUME_YES" = "true" ]; then
    echo "  (auto-confirmed) $prompt"
    return 0
  fi
  local answer
  read -r -p "$prompt [yes/no]: " answer
  [ "$answer" = "yes" ]
}

run() {
  echo "+ $*"
  if confirm "Run this command?"; then
    "$@"
  else
    echo "  skipped."
  fi
}

# --------------------------------------------------------------- ECS services --
for pair in "backend:$BACKEND_SERVICE_ARN" "frontend:$FRONTEND_SERVICE_ARN"; do
  name="${pair%%:*}"
  arn="${pair#*:}"
  if [ -z "$arn" ]; then
    echo "No $name service ARN recorded; skipping."
    continue
  fi
  if ! aws ecs describe-express-gateway-service --region "$AWS_REGION" \
    --service-arn "$arn" >/dev/null 2>&1; then
    echo "$name service not found; skipping."
    continue
  fi
  run aws ecs delete-express-gateway-service --region "$AWS_REGION" --service-arn "$arn"
done

echo "Waiting for services to drain ..."
sleep 30

# -------------------------------------------------------------------- secrets --
for name in "$SES_SECRET_NAME" "$DATABASE_SECRET_NAME" "$DJANGO_SECRET_NAME"; do
  if aws secretsmanager describe-secret --region "$AWS_REGION" --secret-id "$name" >/dev/null 2>&1; then
    run aws secretsmanager delete-secret \
      --region "$AWS_REGION" \
      --secret-id "$name" \
      --force-delete-without-recovery
  fi
done

# --------------------------------------------------------------- SES SMTP user --
if aws iam get-user --user-name "$SES_SMTP_USER_NAME" >/dev/null 2>&1; then
  for key in $(aws iam list-access-keys --user-name "$SES_SMTP_USER_NAME" \
    --query 'AccessKeyMetadata[].AccessKeyId' --output text); do
    run aws iam delete-access-key --user-name "$SES_SMTP_USER_NAME" --access-key-id "$key"
  done
  run aws iam delete-user-policy --user-name "$SES_SMTP_USER_NAME" --policy-name "${APP_NAME}-ses-send"
  run aws iam delete-user --user-name "$SES_SMTP_USER_NAME"
fi

# ------------------------------------------------------------------------- IAM --
if [ "$KEEP_DATA" = "true" ]; then
  echo "Keeping RDS and S3 (--keep-data)."
else
  if aws rds describe-db-instances --region "$AWS_REGION" \
    --db-instance-identifier "$DB_INSTANCE_ID" >/dev/null 2>&1; then
    run aws rds delete-db-instance \
      --region "$AWS_REGION" \
      --db-instance-identifier "$DB_INSTANCE_ID" \
      --skip-final-snapshot \
      --delete-automated-backups
    run aws rds wait db-instance-deleted --region "$AWS_REGION" \
      --db-instance-identifier "$DB_INSTANCE_ID"
  fi
fi

for role in "$TASK_ROLE_NAME" "$EXECUTION_ROLE_NAME" "$INFRASTRUCTURE_ROLE_NAME"; do
  if aws iam get-role --role-name "$role" >/dev/null 2>&1; then
    for arn in $(aws iam list-attached-role-policies --role-name "$role" \
      --query 'AttachedPolicies[].PolicyArn' --output text); do
      run aws iam detach-role-policy --role-name "$role" --policy-arn "$arn"
    done
    run aws iam delete-role --role-name "$role"
  fi
done

for policy in "$S3_POLICY_NAME" "$SECRETS_POLICY_NAME"; do
  arn="arn:aws:iam::${ACCOUNT_ID}:policy/${policy}"
  if aws iam get-policy --policy-arn "$arn" >/dev/null 2>&1; then
    for version in $(aws iam list-policy-versions --policy-arn "$arn" \
      --query 'Versions[?IsDefaultVersion==`false`].VersionId' --output text); do
      run aws iam delete-policy-version --policy-arn "$arn" --version-id "$version"
    done
    run aws iam delete-policy --policy-arn "$arn"
  fi
done

# -------------------------------------------------------------------------- S3 --
if [ "$KEEP_DATA" = "false" ] && [ -n "${BUCKET_NAME:-}" ]; then
  if aws s3api head-bucket --bucket "$BUCKET_NAME" 2>/dev/null; then
    if [ "$FORCE_BUCKET" = "true" ]; then
      run aws s3 rm "s3://$BUCKET_NAME" --recursive
    else
      COUNT="$(aws s3api list-objects-v2 --bucket "$BUCKET_NAME" \
        --query 'KeyCount' --output text 2>/dev/null || echo 0)"
      if [ "${COUNT:-0}" != "0" ] && [ "${COUNT:-0}" != "None" ]; then
        echo "Bucket $BUCKET_NAME still has $COUNT objects; pass --force-bucket to empty it."
      else
        run aws s3api delete-bucket --bucket "$BUCKET_NAME" --region "$AWS_REGION"
      fi
    fi
  fi
fi

# ------------------------------------------------------------------------ ECR --
for repo in "$ECR_BACKEND_REPO" "$ECR_FRONTEND_REPO"; do
  if aws ecr describe-repositories --region "$AWS_REGION" --repository-names "$repo" >/dev/null 2>&1; then
    run aws ecr delete-repository --region "$AWS_REGION" --repository-name "$repo" --force
  fi
done

echo
echo "Teardown finished. Remaining resources are those you skipped."
echo "Check: aws rds describe-db-instances, aws s3 ls, aws ecs list-clusters"
