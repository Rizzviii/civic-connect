#!/usr/bin/env bash
# Create a private RDS for PostgreSQL instance for CivicConnect.
# The master password is managed by RDS in Secrets Manager; no password is
# written to disk or printed by this script.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$SCRIPT_DIR/config.sh"

print_existing() {
  local endpoint port sg secret
  endpoint="$(aws rds describe-db-instances --region "$AWS_REGION" \
    --db-instance-identifier "$DB_INSTANCE_ID" \
    --query 'DBInstances[0].Endpoint.Address' --output text)"
  port="$(aws rds describe-db-instances --region "$AWS_REGION" \
    --db-instance-identifier "$DB_INSTANCE_ID" \
    --query 'DBInstances[0].Endpoint.Port' --output text)"
  sg="$(aws rds describe-db-instances --region "$AWS_REGION" \
    --db-instance-identifier "$DB_INSTANCE_ID" \
    --query 'DBInstances[0].VpcSecurityGroups[0].VpcSecurityGroupId' --output text)"
  secret="$(aws rds describe-db-instances --region "$AWS_REGION" \
    --db-instance-identifier "$DB_INSTANCE_ID" \
    --query 'DBInstances[0].MasterUserSecret.SecretArn' --output text)"
  local vpc
  vpc="$(aws ec2 describe-security-groups --region "$AWS_REGION" \
    --group-ids "$sg" --query 'SecurityGroups[0].VpcId' --output text 2>/dev/null || true)"

  echo "RDS instance already exists: $DB_INSTANCE_ID"
  echo "  Endpoint: $endpoint:$port"
  echo "  Database: $DB_NAME"
  echo "  Security group: $sg"
  echo "  Master secret: $secret"

  set_state RDS_ENDPOINT "$endpoint"
  set_state RDS_PORT "$port"
  set_state RDS_SG_ID "$sg"
  set_state RDS_MASTER_SECRET_ARN "$secret"
  if [ -n "${vpc:-}" ] && [ "$vpc" != "None" ]; then
    set_state RDS_VPC_ID "$vpc"
  fi
}

if aws rds describe-db-instances --region "$AWS_REGION" \
  --db-instance-identifier "$DB_INSTANCE_ID" >/dev/null 2>&1; then
  print_existing
  exit 0
fi

VPC_ID="$(aws ec2 describe-vpcs --region "$AWS_REGION" \
  --filters Name=is-default,Values=true \
  --query 'Vpcs[0].VpcId' --output text)"
if [ -z "$VPC_ID" ] || [ "$VPC_ID" = "None" ]; then
  echo "No default VPC found in $AWS_REGION. Create one or set up a VPC first." >&2
  exit 1
fi
echo "Using default VPC: $VPC_ID"

mapfile -t SUBNET_IDS < <(aws ec2 describe-subnets --region "$AWS_REGION" \
  --filters "Name=vpc-id,Values=$VPC_ID" \
  --query 'Subnets[].SubnetId' --output text | tr '\t' '\n' | sed '/^$/d')
if [ "${#SUBNET_IDS[@]}" -lt 2 ]; then
  echo "The default VPC needs at least two subnets for an RDS subnet group." >&2
  exit 1
fi

if aws rds describe-db-subnet-groups --region "$AWS_REGION" \
  --db-subnet-group-name "$DB_SUBNET_GROUP" >/dev/null 2>&1; then
  echo "DB subnet group exists: $DB_SUBNET_GROUP"
else
  echo "Creating DB subnet group: $DB_SUBNET_GROUP"
  aws rds create-db-subnet-group \
    --region "$AWS_REGION" \
    --db-subnet-group-name "$DB_SUBNET_GROUP" \
    --db-subnet-group-description "CivicConnect RDS subnets" \
    --subnet-ids "${SUBNET_IDS[@]}" \
    --tags Key=Project,Value=civicconnect >/dev/null
fi

RDS_SG_ID="$(aws ec2 describe-security-groups --region "$AWS_REGION" \
  --filters "Name=group-name,Values=$RDS_SG_NAME" "Name=vpc-id,Values=$VPC_ID" \
  --query 'SecurityGroups[0].GroupId' --output text 2>/dev/null || true)"
if [ -z "$RDS_SG_ID" ] || [ "$RDS_SG_ID" = "None" ]; then
  echo "Creating RDS security group: $RDS_SG_NAME"
  RDS_SG_ID="$(aws ec2 create-security-group \
    --region "$AWS_REGION" \
    --group-name "$RDS_SG_NAME" \
    --description "CivicConnect RDS - allow 5432 from ECS only" \
    --vpc-id "$VPC_ID" \
    --query 'GroupId' --output text)"
  aws ec2 create-tags --region "$AWS_REGION" \
    --resources "$RDS_SG_ID" \
    --tags Key=Project,Value=civicconnect
else
  echo "RDS security group exists: $RDS_SG_ID"
fi

echo "Creating RDS PostgreSQL instance (this takes 5-15 minutes) ..."
aws rds create-db-instance \
  --region "$AWS_REGION" \
  --db-instance-identifier "$DB_INSTANCE_ID" \
  --db-instance-class "$DB_INSTANCE_CLASS" \
  --engine postgres \
  --master-username "$DB_USERNAME" \
  --manage-master-user-password \
  --allocated-storage "$DB_ALLOCATED_STORAGE" \
  --storage-type gp3 \
  --db-name "$DB_NAME" \
  --vpc-security-group-ids "$RDS_SG_ID" \
  --db-subnet-group-name "$DB_SUBNET_GROUP" \
  --no-publicly-accessible \
  --no-multi-az \
  --backup-retention-period 0 \
  --auto-minor-version-upgrade \
  --no-deletion-protection \
  --tags Key=Project,Value=civicconnect >/dev/null

echo "Waiting for RDS to become available ..."
aws rds wait db-instance-available --region "$AWS_REGION" \
  --db-instance-identifier "$DB_INSTANCE_ID"

RDS_ENDPOINT="$(aws rds describe-db-instances --region "$AWS_REGION" \
  --db-instance-identifier "$DB_INSTANCE_ID" \
  --query 'DBInstances[0].Endpoint.Address' --output text)"
RDS_PORT="$(aws rds describe-db-instances --region "$AWS_REGION" \
  --db-instance-identifier "$DB_INSTANCE_ID" \
  --query 'DBInstances[0].Endpoint.Port' --output text)"
RDS_MASTER_SECRET_ARN="$(aws rds describe-db-instances --region "$AWS_REGION" \
  --db-instance-identifier "$DB_INSTANCE_ID" \
  --query 'DBInstances[0].MasterUserSecret.SecretArn' --output text)"

set_state RDS_ENDPOINT "$RDS_ENDPOINT"
set_state RDS_PORT "$RDS_PORT"
set_state RDS_SG_ID "$RDS_SG_ID"
set_state RDS_MASTER_SECRET_ARN "$RDS_MASTER_SECRET_ARN"
set_state RDS_VPC_ID "$VPC_ID"

cat <<EOF

RDS is ready:
  Endpoint:       $RDS_ENDPOINT:$RDS_PORT
  Database:       $DB_NAME
  Master user:    $DB_USERNAME
  Security group: $RDS_SG_ID
  Master secret:  $RDS_MASTER_SECRET_ARN

IMPORTANT: port 5432 is closed until you allow the ECS service's security
group. Do that in 07-post-deploy.md after the backend service exists. Never
open 5432 to 0.0.0.0/0.
EOF
