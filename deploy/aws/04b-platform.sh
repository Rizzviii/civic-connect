#!/usr/bin/env bash
# Create the shared platform primitives the Express services need:
#   1. the ECS cluster (Express Mode does not create it for you)
#   2. the CloudWatch Logs groups referenced by the service definitions
#
# The execution role may write to existing log groups but may not create them,
# so the groups must exist before a service starts.
#
# Git Bash rewrites arguments that start with "/" into Windows paths before
# handing them to aws.exe, which would turn "/ecs/x" into "C:/Program Files/...".
# MSYS_NO_PATHCONV=1 keeps the log group names intact.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$SCRIPT_DIR/config.sh"

# ------------------------------------------------------------------- cluster --
if [ "$(aws ecs describe-clusters --region "$AWS_REGION" \
  --clusters "$ECS_CLUSTER" \
  --query 'clusters[0].status' --output text 2>/dev/null || true)" = "ACTIVE" ]; then
  echo "ECS cluster exists: $ECS_CLUSTER"
else
  echo "Creating ECS cluster: $ECS_CLUSTER"
  aws ecs create-cluster --region "$AWS_REGION" \
    --cluster-name "$ECS_CLUSTER" \
    --tags key=Project,value=civicconnect >/dev/null
fi

# ---------------------------------------------------------------- log groups --
ensure_log_group() {
  local name="$1"
  if MSYS_NO_PATHCONV=1 aws logs describe-log-groups --region "$AWS_REGION" \
    --log-group-name-prefix "$name" \
    --query "logGroups[?logGroupName=='$name'].logGroupName" \
    --output text | grep -qx "$name"; then
    echo "Log group exists: $name"
  else
    echo "Creating log group: $name"
    MSYS_NO_PATHCONV=1 aws logs create-log-group --region "$AWS_REGION" \
      --log-group-name "$name"
    MSYS_NO_PATHCONV=1 aws logs put-retention-policy --region "$AWS_REGION" \
      --log-group-name "$name" --retention-in-days 14
    MSYS_NO_PATHCONV=1 aws logs tag-log-group --region "$AWS_REGION" \
      --log-group-name "$name" --tags Project=civicconnect
  fi
}

ensure_log_group "$BACKEND_LOG_GROUP"
ensure_log_group "$FRONTEND_LOG_GROUP"

echo "ECS cluster and CloudWatch log groups are ready."
