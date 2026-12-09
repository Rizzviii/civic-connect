#!/usr/bin/env bash
# Create the private S3 bucket used for complaint images.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$SCRIPT_DIR/config.sh"

if [ -z "${BUCKET_NAME:-}" ]; then
  SUFFIX="$(python -c 'import secrets; print(secrets.token_hex(3))')"
  BUCKET_NAME="${APP_NAME}-media-${ACCOUNT_ID}-${SUFFIX}"
  set_state BUCKET_SUFFIX "$SUFFIX"
  set_state BUCKET_NAME "$BUCKET_NAME"
fi

if aws s3api head-bucket --bucket "$BUCKET_NAME" 2>/dev/null; then
  echo "S3 bucket exists: $BUCKET_NAME"
else
  echo "Creating S3 bucket: $BUCKET_NAME"
  if [ "$AWS_REGION" = "us-east-1" ]; then
    aws s3api create-bucket \
      --bucket "$BUCKET_NAME" \
      --region "$AWS_REGION" >/dev/null
  else
    aws s3api create-bucket \
      --bucket "$BUCKET_NAME" \
      --region "$AWS_REGION" \
      --create-bucket-configuration "LocationConstraint=$AWS_REGION" >/dev/null
  fi
  aws s3api wait bucket-exists --bucket "$BUCKET_NAME"
fi

echo "Blocking all public access ..."
aws s3api put-public-access-block \
  --bucket "$BUCKET_NAME" \
  --public-access-block-configuration \
  BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

echo "Enabling default encryption ..."
aws s3api put-bucket-encryption \
  --bucket "$BUCKET_NAME" \
  --server-side-encryption-configuration \
  '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'

aws s3api put-bucket-tagging \
  --bucket "$BUCKET_NAME" \
  --tagging 'TagSet=[{Key=Project,Value=civicconnect}]'

echo "S3 bucket ready (private): s3://$BUCKET_NAME"
