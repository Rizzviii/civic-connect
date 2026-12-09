#!/usr/bin/env bash
# Create the least-privilege IAM roles used by ECS Express Mode.
# The backend task role can only touch the CivicConnect media bucket.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$SCRIPT_DIR/config.sh"

if [ -z "${BUCKET_NAME:-}" ]; then
  echo "BUCKET_NAME is not set. Run ./02-s3.sh first." >&2
  exit 1
fi

ECS_TASKS_TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs-tasks.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
ECS_INFRA_TRUST='{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ecs.amazonaws.com"},"Action":"sts:AssumeRole"}]}'

ensure_role() {
  local name="$1" trust="$2"
  if aws iam get-role --role-name "$name" >/dev/null 2>&1; then
    echo "IAM role exists: $name"
  else
    echo "Creating IAM role: $name"
    aws iam create-role \
      --role-name "$name" \
      --assume-role-policy-document "$trust" \
      --tags Key=Project,Value=civicconnect >/dev/null
  fi
}

# Prints only the policy ARN on stdout. All progress output goes to stderr so
# the caller can capture the ARN with command substitution.
ensure_policy() {
  local name="$1" document="$2"
  local arn="arn:aws:iam::${ACCOUNT_ID}:policy/${name}"
  if aws iam get-policy --policy-arn "$arn" >/dev/null 2>&1; then
    echo "IAM policy exists: $name (adding a new default version)" >&2
    aws iam create-policy-version \
      --policy-arn "$arn" \
      --policy-document "$document" \
      --set-as-default >/dev/null 2>&1 || \
      echo "  Policy document unchanged or version limit reached; keeping current version." >&2
  else
    echo "Creating IAM policy: $name" >&2
    aws iam create-policy \
      --policy-name "$name" \
      --policy-document "$document" \
      --tags Key=Project,Value=civicconnect >/dev/null
  fi
  printf '%s\n' "$arn"
}

# ---------------------------------------------------------------- task role --
ensure_role "$TASK_ROLE_NAME" "$ECS_TASKS_TRUST"

S3_POLICY=$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ReadWriteDeleteObjects",
      "Effect": "Allow",
      "Action": [
        "s3:PutObject",
        "s3:GetObject",
        "s3:DeleteObject"
      ],
      "Resource": "arn:aws:s3:::${BUCKET_NAME}/*"
    },
    {
      "Sid": "ListBucket",
      "Effect": "Allow",
      "Action": [
        "s3:ListBucket"
      ],
      "Resource": "arn:aws:s3:::${BUCKET_NAME}"
    }
  ]
}
JSON
)
S3_POLICY_ARN="$(ensure_policy "$S3_POLICY_NAME" "$S3_POLICY")"
aws iam attach-role-policy --role-name "$TASK_ROLE_NAME" --policy-arn "$S3_POLICY_ARN"

# ----------------------------------------------------------- execution role --
# ECS needs this role to pull images from ECR, write CloudWatch Logs, and read
# the Secrets Manager values injected into the container.
ensure_role "$EXECUTION_ROLE_NAME" "$ECS_TASKS_TRUST"
aws iam attach-role-policy \
  --role-name "$EXECUTION_ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSTaskExecutionRolePolicy

SECRETS_POLICY=$(cat <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "secretsmanager:GetSecretValue"
      ],
      "Resource": [
        "arn:aws:secretsmanager:${AWS_REGION}:${ACCOUNT_ID}:secret:${APP_NAME}/*"
      ]
    }
  ]
}
JSON
)
SECRETS_POLICY_ARN="$(ensure_policy "$SECRETS_POLICY_NAME" "$SECRETS_POLICY")"
aws iam attach-role-policy --role-name "$EXECUTION_ROLE_NAME" --policy-arn "$SECRETS_POLICY_ARN"

# -------------------------------------------------------- infrastructure role --
# Express Mode uses this role to create the ALB, target groups, security
# groups, and auto-scaling policies on your behalf.
ensure_role "$INFRASTRUCTURE_ROLE_NAME" "$ECS_INFRA_TRUST"
aws iam attach-role-policy \
  --role-name "$INFRASTRUCTURE_ROLE_NAME" \
  --policy-arn arn:aws:iam::aws:policy/service-role/AmazonECSInfrastructureRoleforExpressGatewayServices

set_state TASK_ROLE_ARN "arn:aws:iam::${ACCOUNT_ID}:role/${TASK_ROLE_NAME}"
set_state EXECUTION_ROLE_ARN "arn:aws:iam::${ACCOUNT_ID}:role/${EXECUTION_ROLE_NAME}"
set_state INFRASTRUCTURE_ROLE_ARN "arn:aws:iam::${ACCOUNT_ID}:role/${INFRASTRUCTURE_ROLE_NAME}"

cat <<EOF

IAM is ready:
  Task role:           arn:aws:iam::${ACCOUNT_ID}:role/${TASK_ROLE_NAME}
  Execution role:      arn:aws:iam::${ACCOUNT_ID}:role/${EXECUTION_ROLE_NAME}
  Infrastructure role: arn:aws:iam::${ACCOUNT_ID}:role/${INFRASTRUCTURE_ROLE_NAME}

IAM is eventually consistent. If the ECS create call fails with an assume-role
error, wait about a minute and retry.
EOF
