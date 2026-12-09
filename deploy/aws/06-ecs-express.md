# 06 - Create the ECS Express Mode services

This is the step that turns the pushed images into two public HTTPS URLs.

Run every command from the repository root in **Git Bash** (or any bash shell
with the AWS CLI and Docker installed):

```bash
cd deploy/aws
source ./config.sh
mkdir -p .work
```

`config.sh` loads `deploy/aws/.state.env`, which was written by scripts
01-05. If a value is missing, run the earlier script again.

> **Region:** this account's SCP only allows `ap-southeast-2`. If you have not
> exported it yet, run `export AWS_REGION=ap-southeast-2` before
> `source ./config.sh`. The scripts default to `ap-south-1`, which this
> account denies.

Before starting, make sure `./04b-platform.sh` has created the ECS cluster and
the two CloudWatch log groups. Express Mode does not create the cluster, and
the execution role can write to existing log groups but cannot create them.

> Create and update calls use `--monitor-resources --monitor-mode TEXT-ONLY`.
> The CLI streams provisioning progress and returns once the service is
> `ACTIVE`; `TEXT-ONLY` keeps the output readable in both a terminal and a
> captured script log. Each step still checks
> `describe-express-gateway-service` afterwards, so a failed rollout is obvious.

> **Docs checked on 2026-12-08.** The `aws ecs create-express-gateway-service`,
> `update-express-gateway-service`, `describe-express-gateway-service`, and
> `delete-express-gateway-service` commands below were verified against:
> - https://docs.aws.amazon.com/AmazonECS/latest/developerguide/express-service-getting-started.html
> - https://docs.aws.amazon.com/cli/latest/reference/ecs/create-express-gateway-service.html
> - https://docs.aws.amazon.com/cli/latest/reference/ecs/update-express-gateway-service.html
> - https://docs.aws.amazon.com/cli/latest/reference/ecs/describe-express-gateway-service.html
>
> The real URL is **generated**, not derived from the service name. In this
> account/region the backend came back as
> `https://ci-<hash>.ecs.ap-southeast-2.on.aws`, so always read the endpoint
> back with `describe-express-gateway-service` instead of predicting it. (The
> `https://<service-name>.ecs.<region>.on.aws` form in the docs is not what
> Express Mode produced here.) The two IAM trust policies and the
> `AmazonECSInfrastructureRoleforExpressGatewayServices` managed policy are
> confirmed by the docs. What is **not** documented is
> whether the security group in `networkConfiguration` is the load balancer's,
> the task's, or both. Section 2 therefore allows every security group the
> service reports and gives a VPC-CIDR fallback if the database is still
> unreachable.

## 1. Create the backend service

The backend listens on port 8000 and is health-checked at `/health/`. That
path is handled by `config.middleware.HealthCheckMiddleware` before Django's
host validation, so the ALB can use the container IP as the Host header.

Generate the create request with Python so quoting is reliable:

```bash
python - <<'PY'
import json, os

backend_url = os.environ["BACKEND_URL"].rstrip("/")
frontend_url = os.environ["FRONTEND_URL"].rstrip("/")
backend_host = backend_url.replace("https://", "").replace("http://", "").rstrip("/")

# SES is configured in 07. Until then the console email backend is used, so
# enforcing verification would lock everyone out; enable it only once SES is
# configured. The flag is independent of whether SMTP is configured, so you can
# send mail from a verified sandbox identity before enforcing verification.
ses_from = os.environ.get("SES_FROM_EMAIL", "").strip()
require_verification = os.environ.get(
    "REQUIRE_EMAIL_VERIFICATION", "False"
).strip().lower() in ("1", "true", "yes")

environment = [
    {"name": "DJANGO_DEBUG", "value": "False"},
    {"name": "DJANGO_ALLOWED_HOSTS", "value": f"{backend_host},localhost,127.0.0.1"},
    {"name": "CORS_ALLOWED_ORIGINS", "value": frontend_url},
    {"name": "CSRF_TRUSTED_ORIGINS", "value": f"{backend_url},{frontend_url}"},
    {"name": "AWS_STORAGE_BUCKET_NAME", "value": os.environ["BUCKET_NAME"]},
    {"name": "AWS_S3_REGION_NAME", "value": os.environ["AWS_REGION"]},
    {"name": "AWS_QUERYSTRING_AUTH", "value": "True"},
    {"name": "AWS_QUERYSTRING_EXPIRE", "value": "3600"},
    {"name": "REQUIRE_EMAIL_VERIFICATION", "value": "True" if require_verification else "False"},
    {"name": "EMAIL_VERIFICATION_TTL_MINUTES", "value": "15"},
    # The Express Mode ALB terminates TLS. Do not let Django redirect again.
    {"name": "SECURE_SSL_REDIRECT", "value": "False"},
]

if ses_from:
    environment += [
        {"name": "EMAIL_HOST", "value": f"email-smtp.{os.environ['AWS_REGION']}.amazonaws.com"},
        {"name": "EMAIL_PORT", "value": "587"},
        {"name": "EMAIL_USE_TLS", "value": "True"},
        {"name": "DEFAULT_FROM_EMAIL", "value": ses_from},
        {"name": "CONTACT_EMAIL", "value": ses_from},
    ]

doc = {
    "serviceName": os.environ["BACKEND_SERVICE_NAME"],
    "cluster": os.environ["ECS_CLUSTER"],
    "executionRoleArn": os.environ["EXECUTION_ROLE_ARN"],
    "infrastructureRoleArn": os.environ["INFRASTRUCTURE_ROLE_ARN"],
    "taskRoleArn": os.environ["TASK_ROLE_ARN"],
    "cpu": "512",
    "memory": "1024",
    "healthCheckPath": "/health/",
    "primaryContainer": {
        "image": os.environ["BACKEND_IMAGE"],
        "containerPort": 8000,
        "awsLogsConfiguration": {
            "logGroup": "/ecs/" + os.environ["BACKEND_SERVICE_NAME"],
            "logStreamPrefix": "ecs",
        },
        "environment": environment,
        "secrets": [
            {"name": "DJANGO_SECRET_KEY", "valueFrom": os.environ["DJANGO_SECRET_ARN"]},
            {"name": "DATABASE_URL", "valueFrom": os.environ["DATABASE_SECRET_ARN"]},
        ],
    },
    "scalingTarget": {"minTaskCount": 1, "maxTaskCount": 2},
    "tags": [{"key": "Project", "value": "civicconnect"}],
}
json.dump(doc, open(".work/backend-express.json", "w"), indent=2)
print("wrote .work/backend-express.json")
PY
```

Create it if it does not already exist, then poll until it is `ACTIVE`.
`--monitor-resources` can keep streaming after the service reaches a steady
state, so the poll below is the authoritative check (up to 20 minutes):

```bash
BACKEND_SERVICE_ARN="arn:aws:ecs:${AWS_REGION}:${ACCOUNT_ID}:service/${ECS_CLUSTER}/${BACKEND_SERVICE_NAME}"

if aws ecs describe-express-gateway-service --region "$AWS_REGION" \
  --service-arn "$BACKEND_SERVICE_ARN" >/dev/null 2>&1; then
  echo "Backend service already exists."
else
  aws ecs create-express-gateway-service \
    --region "$AWS_REGION" \
    --cli-input-json "$(cat .work/backend-express.json)" >/dev/null
  echo "Create accepted; waiting for the service to become ACTIVE ..."
fi

STATUS=""
for _ in $(seq 1 80); do
  STATUS="$(aws ecs describe-express-gateway-service --region "$AWS_REGION" \
    --service-arn "$BACKEND_SERVICE_ARN" \
    --query 'service.status.statusCode' --output text 2>/dev/null || echo PENDING)"
  case "$STATUS" in
    ACTIVE|FAILED) break ;;
  esac
  printf '.'
  sleep 15
done
echo
echo "Backend status: $STATUS"
if [ "$STATUS" != "ACTIVE" ]; then
  echo "Backend did not become ACTIVE. Inspect the service and CloudWatch logs." >&2
  exit 1
fi

# ACTIVE only means the config was accepted; the ALB is still provisioning and
# no task is running yet (observed 2026-12-09). Wait for a running task before
# checking the URL, otherwise DNS does not resolve and /health/ returns 000.
for _ in $(seq 1 40); do
  RUNNING="$(aws ecs describe-services --region "$AWS_REGION" --cluster "$ECS_CLUSTER" \
    --services "$BACKEND_SERVICE_NAME" \
    --query 'services[0].runningCount' --output text 2>/dev/null || echo 0)"
  [ "$RUNNING" -ge 1 ] && break
  printf '+'
  sleep 15
done
echo
echo "Backend running tasks: ${RUNNING:-0}"
```

Get the real URL and save it:

```bash
BACKEND_URL="$(aws ecs describe-express-gateway-service --region "$AWS_REGION" \
  --service-arn "$BACKEND_SERVICE_ARN" --output json \
  | python -c 'import json,sys; s=json.load(sys.stdin)["service"]; c=max(s["activeConfigurations"], key=lambda x: x["createdAt"]); print(c["ingressPaths"][0]["endpoint"].rstrip("/"))')"
set_state BACKEND_URL "$BACKEND_URL"
set_state BACKEND_SERVICE_ARN "$BACKEND_SERVICE_ARN"
echo "Backend URL: $BACKEND_URL"
```

## 2. Allow the backend task to reach RDS

RDS port 5432 is closed by default. Express Mode created the security groups
for the service; allow them (and only them) to reach PostgreSQL. Never open
5432 to `0.0.0.0/0`.

```bash
mapfile -t BACKEND_ECS_SGS < <(
  aws ecs describe-express-gateway-service --region "$AWS_REGION" \
    --service-arn "$BACKEND_SERVICE_ARN" --output json \
  | python -c 'import json,sys; s=json.load(sys.stdin)["service"]; c=max(s["activeConfigurations"], key=lambda x: x["createdAt"]); print("\n".join(c["networkConfiguration"]["securityGroups"]))'
)

if [ "${#BACKEND_ECS_SGS[@]}" -eq 0 ]; then
  echo "No security groups reported for the backend service." >&2
  exit 1
fi

for sg in "${BACKEND_ECS_SGS[@]}"; do
  echo "Allowing $sg -> RDS on 5432"
  if ! aws ec2 authorize-security-group-ingress \
    --region "$AWS_REGION" \
    --group-id "$RDS_SG_ID" \
    --protocol tcp --port 5432 \
    --source-group "$sg" 2>.work/rds-ingress.err; then
    if grep -q InvalidPermission.Duplicate .work/rds-ingress.err; then
      echo "  already allowed."
    else
      cat .work/rds-ingress.err >&2
      exit 1
    fi
  fi
done
rm -f .work/rds-ingress.err
```

**Fallback if the database is still unreachable.** Some Express Mode
deployments report only the load balancer's security group, while tasks use a
different one. The migration task in `07-post-deploy.md` is the real test. If
it fails with a connection timeout, allow the VPC's own CIDR instead. This
stays private to the VPC; it is not a public rule.

```bash
VPC_CIDR="$(aws ec2 describe-vpcs --region "$AWS_REGION" \
  --vpc-ids "$RDS_VPC_ID" --query 'Vpcs[0].CidrBlock' --output text)"
echo "Fallback: allow $VPC_CIDR -> RDS on 5432"

aws ec2 authorize-security-group-ingress \
  --region "$AWS_REGION" \
  --group-id "$RDS_SG_ID" \
  --protocol tcp --port 5432 \
  --cidr "$VPC_CIDR"
```

## 3. Build and push the frontend with the real backend URL

`NEXT_PUBLIC_API_URL` is compiled into the browser bundle, so this must run
after the backend URL is known. The script appends `/api` if needed.

```bash
./01-ecr.sh frontend "$BACKEND_URL"
source ./config.sh
```

## 4. Create the frontend service

The frontend listens on port 3000. Its health check is `/`.

```bash
python - <<'PY'
import json, os

doc = {
    "serviceName": os.environ["FRONTEND_SERVICE_NAME"],
    "cluster": os.environ["ECS_CLUSTER"],
    "executionRoleArn": os.environ["EXECUTION_ROLE_ARN"],
    "infrastructureRoleArn": os.environ["INFRASTRUCTURE_ROLE_ARN"],
    "cpu": "256",
    "memory": "512",
    "healthCheckPath": "/",
    "primaryContainer": {
        "image": os.environ["FRONTEND_IMAGE"],
        "containerPort": 3000,
        "awsLogsConfiguration": {
            "logGroup": "/ecs/" + os.environ["FRONTEND_SERVICE_NAME"],
            "logStreamPrefix": "ecs",
        },
        "environment": [
            {"name": "PORT", "value": "3000"},
            {"name": "HOSTNAME", "value": "0.0.0.0"},
        ],
    },
    "scalingTarget": {"minTaskCount": 1, "maxTaskCount": 2},
    "tags": [{"key": "Project", "value": "civicconnect"}],
}
json.dump(doc, open(".work/frontend-express.json", "w"), indent=2)
print("wrote .work/frontend-express.json")
PY
```

Create the service and poll until it is `ACTIVE`:

```bash
FRONTEND_SERVICE_ARN="arn:aws:ecs:${AWS_REGION}:${ACCOUNT_ID}:service/${ECS_CLUSTER}/${FRONTEND_SERVICE_NAME}"

if aws ecs describe-express-gateway-service --region "$AWS_REGION" \
  --service-arn "$FRONTEND_SERVICE_ARN" >/dev/null 2>&1; then
  echo "Frontend service already exists."
else
  aws ecs create-express-gateway-service \
    --region "$AWS_REGION" \
    --cli-input-json "$(cat .work/frontend-express.json)" >/dev/null
  echo "Create accepted; waiting for the service to become ACTIVE ..."
fi

STATUS=""
for _ in $(seq 1 80); do
  STATUS="$(aws ecs describe-express-gateway-service --region "$AWS_REGION" \
    --service-arn "$FRONTEND_SERVICE_ARN" \
    --query 'service.status.statusCode' --output text 2>/dev/null || echo PENDING)"
  case "$STATUS" in
    ACTIVE|FAILED) break ;;
  esac
  printf '.'
  sleep 15
done
echo
echo "Frontend status: $STATUS"
if [ "$STATUS" != "ACTIVE" ]; then
  echo "Frontend did not become ACTIVE. Inspect the service and CloudWatch logs." >&2
  exit 1
fi

# ACTIVE only means the config was accepted; wait for a running task too.
for _ in $(seq 1 40); do
  RUNNING="$(aws ecs describe-services --region "$AWS_REGION" --cluster "$ECS_CLUSTER" \
    --services "$FRONTEND_SERVICE_NAME" \
    --query 'services[0].runningCount' --output text 2>/dev/null || echo 0)"
  [ "$RUNNING" -ge 1 ] && break
  printf '+'
  sleep 15
done
echo
echo "Frontend running tasks: ${RUNNING:-0}"

FRONTEND_URL="$(aws ecs describe-express-gateway-service --region "$AWS_REGION" \
  --service-arn "$FRONTEND_SERVICE_ARN" --output json \
  | python -c 'import json,sys; s=json.load(sys.stdin)["service"]; c=max(s["activeConfigurations"], key=lambda x: x["createdAt"]); print(c["ingressPaths"][0]["endpoint"].rstrip("/"))')"
set_state FRONTEND_URL "$FRONTEND_URL"
set_state FRONTEND_SERVICE_ARN "$FRONTEND_SERVICE_ARN"
echo "Frontend URL: $FRONTEND_URL"
```

## 5. Continue with 07

The backend was created with the frontend URL predicted from the service name.
The real URLs are generated, so `07-post-deploy.md` rewrites
`CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`, and `DJANGO_ALLOWED_HOSTS`
with the endpoints read back from both services and redeploys the backend.
Until that runs, `/health/` works but `/api/health/` returns 400
(DisallowedHost) because the predicted host is not the real one.

Before moving on, confirm the two services are active:

```bash
aws ecs describe-express-gateway-service --region "$AWS_REGION" \
  --service-arn "$BACKEND_SERVICE_ARN" \
  --query 'service.{name:serviceName,status:status.statusCode,url:activeConfigurations[0].ingressPaths[0].endpoint}'

aws ecs describe-express-gateway-service --region "$AWS_REGION" \
  --service-arn "$FRONTEND_SERVICE_ARN" \
  --query 'service.{name:serviceName,status:status.statusCode,url:activeConfigurations[0].ingressPaths[0].endpoint}'
```
