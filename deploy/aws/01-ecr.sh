#!/usr/bin/env bash
# Create the ECR repositories and build/push the CivicConnect images.
#
# Usage:
#   ./01-ecr.sh backend
#   ./01-ecr.sh frontend https://civicconnect-backend.ecs.<region>.on.aws
#   ./01-ecr.sh all https://civicconnect-backend.ecs.<region>.on.aws
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
. "$SCRIPT_DIR/config.sh"

TARGET="${1:-all}"
BACKEND_URL_ARG="${2:-}"

if [ -n "$BACKEND_URL_ARG" ]; then
  BACKEND_URL="$BACKEND_URL_ARG"
fi

# The frontend expects the API base URL, including the /api suffix.
API_URL="${BACKEND_URL%/}"
case "$API_URL" in
  */api) ;;
  *) API_URL="$API_URL/api" ;;
esac

ensure_repo() {
  local repo="$1"
  if aws ecr describe-repositories --region "$AWS_REGION" --repository-names "$repo" >/dev/null 2>&1; then
    echo "ECR repository exists: $repo"
  else
    echo "Creating ECR repository: $repo"
    aws ecr create-repository \
      --region "$AWS_REGION" \
      --repository-name "$repo" \
      --image-scanning-configuration scanOnPush=true \
      --encryption-configuration encryptionType=AES256 \
      --tags Key=Project,Value=civicconnect >/dev/null
  fi

  aws ecr put-lifecycle-policy \
    --region "$AWS_REGION" \
    --repository-name "$repo" \
    --lifecycle-policy-text '{"rules":[{"rulePriority":1,"description":"Expire untagged images after 14 days","selection":{"tagStatus":"untagged","countType":"sinceImagePushed","countUnit":"days","countNumber":14},"action":{"type":"expire"}}]}' >/dev/null
}

# Path (Windows form for docker.exe) of the project-local config that holds
# the ECR token. It is used only for `docker push`: buildx keeps its builder
# state in the normal Docker config, so builds must keep using that one.
ECR_DOCKER_CONFIG=""

ecr_login() {
  # Docker Desktop's credential helper ("credsStore": "desktop") fails on this
  # machine with "The stub received bad data". Write the registry auth straight
  # into a project-local config instead: docker only needs
  # base64("AWS:<ecr-token>") under auths.<registry>.auth. The file is
  # gitignored and holds a token that expires in 12 hours.
  local cfg_dir="$SCRIPT_DIR/.work/docker"
  mkdir -p "$cfg_dir"
  local cfg_path="$cfg_dir"
  if command -v cygpath >/dev/null 2>&1; then
    cfg_path="$(cygpath -w "$cfg_dir")"
  fi

  # Docker contexts are stored inside the config directory. Copy them so the
  # local config can still resolve the desktop-linux endpoint; without this,
  # `docker push` cannot find the daemon.
  if [ -d "$HOME/.docker/contexts" ]; then
    rm -rf "$cfg_dir/contexts"
    cp -R "$HOME/.docker/contexts" "$cfg_dir/" 2>/dev/null || true
  fi

  local token
  token="$(aws ecr get-login-password --region "$AWS_REGION")"
  ECR_TOKEN="$token" python - "$cfg_path" <<'PY'
import base64, json, os, sys

cfg_dir = sys.argv[1]
path = os.path.join(cfg_dir, "config.json")
try:
    with open(path) as fh:
        doc = json.load(fh)
except (OSError, ValueError):
    doc = {}
# Keep the Docker Desktop context; without it docker falls back to the
# unelevated "default" pipe and cannot reach the daemon.
try:
    with open(os.path.expanduser("~/.docker/config.json")) as fh:
        global_cfg = json.load(fh)
    if global_cfg.get("currentContext"):
        doc.setdefault("currentContext", global_cfg["currentContext"])
except (OSError, ValueError):
    pass
doc.pop("credsStore", None)
doc.pop("credHelpers", None)
doc.setdefault("auths", {})[os.environ["ECR_REGISTRY"]] = {
    "auth": base64.b64encode(
        ("AWS:" + os.environ["ECR_TOKEN"]).encode()
    ).decode()
}
with open(path, "w") as fh:
    json.dump(doc, fh)
PY
  ECR_DOCKER_CONFIG="$cfg_path"
  echo "Registry credentials written for $ECR_REGISTRY (valid ~12 h)."
}

build_backend() {
  local image="${ECR_REGISTRY}/${ECR_BACKEND_REPO}:${IMAGE_TAG}"
  echo "Building backend image: $image"
  docker build \
    --platform linux/amd64 \
    -f "$ROOT_DIR/civic-connect-backend/Dockerfile" \
    -t "$image" \
    "$ROOT_DIR/civic-connect-backend"
  DOCKER_CONFIG="$ECR_DOCKER_CONFIG" docker push "$image"
  set_state BACKEND_IMAGE "$image"
  echo "Backend pushed: $image"
}

build_frontend() {
  local image="${ECR_REGISTRY}/${ECR_FRONTEND_REPO}:${IMAGE_TAG}"
  echo "Building frontend image: $image"
  echo "Baking API URL: $API_URL"
  docker build \
    --platform linux/amd64 \
    --build-arg "NEXT_PUBLIC_API_URL=$API_URL" \
    -f "$ROOT_DIR/civic-connect-frontend/Dockerfile" \
    -t "$image" \
    "$ROOT_DIR/civic-connect-frontend"
  DOCKER_CONFIG="$ECR_DOCKER_CONFIG" docker push "$image"
  set_state FRONTEND_IMAGE "$image"
  echo "Frontend pushed: $image"
}

case "$TARGET" in
  backend)
    ensure_repo "$ECR_BACKEND_REPO"
    ecr_login
    build_backend
    ;;
  frontend)
    ensure_repo "$ECR_FRONTEND_REPO"
    ecr_login
    build_frontend
    ;;
  all)
    ensure_repo "$ECR_BACKEND_REPO"
    ensure_repo "$ECR_FRONTEND_REPO"
    ecr_login
    build_backend
    build_frontend
    ;;
  *)
    echo "Usage: $0 [backend|frontend|all] [backend-url]" >&2
    exit 1
    ;;
esac
