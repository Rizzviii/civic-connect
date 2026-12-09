# 07 - Wire the URLs, migrate, create the admin, and smoke test

Run from `deploy/aws` in Git Bash:

```bash
cd deploy/aws
source ./config.sh
mkdir -p .work
```

`BACKEND_URL` and `FRONTEND_URL` in `.state.env` are the real values written
by `06-ecs-express.md`.

## 1. Update the backend with the real frontend URL

The backend was created before the frontend URL existed. This step merges the
real URLs into the running service and redeploys it.

```bash
aws ecs describe-express-gateway-service --region "$AWS_REGION" \
  --service-arn "$BACKEND_SERVICE_ARN" --output json > .work/backend-current.json

SES_SECRET_ARN="$(aws secretsmanager describe-secret --region "$AWS_REGION" \
  --secret-id "$SES_SECRET_NAME" --query ARN --output text 2>/dev/null || true)"

python - <<'PY' > .work/backend-update.json
import json, os

service = json.load(open(".work/backend-current.json"))["service"]
cfg = max(service["activeConfigurations"], key=lambda c: c["createdAt"])
container = cfg["primaryContainer"]

environment = {item["name"]: item["value"] for item in container.get("environment", [])}
backend_url = os.environ["BACKEND_URL"].rstrip("/")
frontend_url = os.environ["FRONTEND_URL"].rstrip("/")
backend_host = backend_url.replace("https://", "").replace("http://", "").rstrip("/")

environment.update({
    "DJANGO_DEBUG": "False",
    "DJANGO_ALLOWED_HOSTS": f"{backend_host},localhost,127.0.0.1",
    "CORS_ALLOWED_ORIGINS": frontend_url,
    "CSRF_TRUSTED_ORIGINS": f"{backend_url},{frontend_url}",
    "SECURE_SSL_REDIRECT": "False",
})

ses_from = os.environ.get("SES_FROM_EMAIL", "").strip()
ses_secret_arn = os.environ.get("SES_SECRET_ARN", "").strip()
require_verification = os.environ.get(
    "REQUIRE_EMAIL_VERIFICATION", "False"
).strip().lower() in ("1", "true", "yes")
environment["REQUIRE_EMAIL_VERIFICATION"] = "True" if require_verification else "False"
environment["EMAIL_VERIFICATION_TTL_MINUTES"] = "15"
if ses_from:
    environment.update({
        "EMAIL_HOST": f"email-smtp.{os.environ['AWS_REGION']}.amazonaws.com",
        "EMAIL_PORT": "587",
        "EMAIL_USE_TLS": "True",
        "DEFAULT_FROM_EMAIL": ses_from,
        "CONTACT_EMAIL": ses_from,
    })

container["environment"] = [
    {"name": name, "value": value} for name, value in environment.items()
]

if ses_secret_arn:
    secrets = {item["name"]: item for item in container.get("secrets", [])}
    for name in ("EMAIL_HOST_USER", "EMAIL_HOST_PASSWORD"):
        secrets[name] = {
            "name": name,
            "valueFrom": f"{ses_secret_arn}:{name}::",
        }
    container["secrets"] = list(secrets.values())

doc = {
    "serviceArn": service["serviceArn"],
    "executionRoleArn": cfg.get("executionRoleArn"),
    "taskRoleArn": cfg.get("taskRoleArn"),
    "healthCheckPath": cfg.get("healthCheckPath", "/health/"),
    "primaryContainer": container,
    "cpu": cfg.get("cpu"),
    "memory": cfg.get("memory"),
    "scalingTarget": cfg.get("scalingTarget"),
}
doc = {key: value for key, value in doc.items() if value is not None}
json.dump(doc, open(".work/backend-update.json", "w"), indent=2)
PY

aws ecs update-express-gateway-service \
  --region "$AWS_REGION" \
  --cli-input-json "$(cat .work/backend-update.json)" >/dev/null
echo "Update accepted; waiting for the new configuration to go live ..."

# The service can stay "ACTIVE" while the new revision rolls out, so wait for
# the newest configuration to contain the new CORS origin as well.
APPLIED="no"
for _ in $(seq 1 80); do
  APPLIED="$(aws ecs describe-express-gateway-service --region "$AWS_REGION" \
    --service-arn "$BACKEND_SERVICE_ARN" --output json \
    | python -c 'import json,os,sys
s=json.load(sys.stdin)["service"]
c=max(s["activeConfigurations"], key=lambda x: x["createdAt"])
env={i["name"]:i["value"] for i in c["primaryContainer"].get("environment",[])}
wanted=os.environ["FRONTEND_URL"].rstrip("/")
print("yes" if env.get("CORS_ALLOWED_ORIGINS")==wanted and s["status"]["statusCode"]=="ACTIVE" else "no")')"
  [ "$APPLIED" = "yes" ] && break
  printf '.'
  sleep 15
done
echo
if [ "$APPLIED" != "yes" ]; then
  echo "The backend did not pick up the new configuration in time." >&2
  exit 1
fi
echo "backend status: ACTIVE with the real URLs applied"

# A config match is not enough: during the rollout the service keeps the OLD
# task registered next to the new one (deployments has two entries, both with a
# running task), so requests can still hit the previous image. Wait until only
# one deployment is left and it is fully running.
for _ in $(seq 1 40); do
  ROLLED="$(aws ecs describe-services --region "$AWS_REGION" --cluster "$ECS_CLUSTER" \
    --services "$BACKEND_SERVICE_NAME" --output json \
    | python -c 'import json,sys
d=json.load(sys.stdin)["services"][0]["deployments"]
p=[x for x in d if x["status"]=="PRIMARY"]
print("yes" if len(d)==1 and p and p[0]["desiredCount"] and p[0]["runningCount"]==p[0]["desiredCount"] else "no")')"
  [ "$ROLLED" = "yes" ] && break
  printf '+'
  sleep 15
done
echo
echo "backend rollout: ${ROLLED:-no}"
```

The URLs are generated by Express Mode, so this step rewrites
`CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`, and `DJANGO_ALLOWED_HOSTS`
with the real endpoints and redeploys the backend.

## 2. Run migrations on the running service

Express Mode does not give you an interactive shell by default. Run a
one-off Fargate task from the service's own task definition, network
configuration, and security group.

```bash
aws ecs describe-express-gateway-service --region "$AWS_REGION" \
  --service-arn "$BACKEND_SERVICE_ARN" --output json > .work/backend-current.json

TASK_DEF="$(python - <<'PY'
import json
s = json.load(open('.work/backend-current.json'))['service']
c = max(s['activeConfigurations'], key=lambda x: x['createdAt'])
print(c['taskDefinitionArn'])
PY
)"
CONTAINER_NAME="$(aws ecs describe-task-definition --region "$AWS_REGION" \
  --task-definition "$TASK_DEF" \
  --query 'taskDefinition.containerDefinitions[0].name' --output text)"
NETWORK="$(python - <<'PY'
import json
s = json.load(open('.work/backend-current.json'))['service']
cfg = max(s['activeConfigurations'], key=lambda x: x['createdAt'])
net = cfg['networkConfiguration']
print('awsvpcConfiguration={subnets=[%s],securityGroups=[%s],assignPublicIp=ENABLED}' % (
    ','.join(net['subnets']), ','.join(net['securityGroups'])))
PY
)"

python - "$CONTAINER_NAME" <<'PY' > .work/migrate-overrides.json
import json, sys
print(json.dumps({"containerOverrides": [{
    "name": sys.argv[1],
    "command": ["python", "manage.py", "migrate", "--noinput"],
}]}))
PY

TASK_ARN="$(aws ecs run-task \
  --region "$AWS_REGION" \
  --cluster "$ECS_CLUSTER" \
  --task-definition "$TASK_DEF" \
  --launch-type FARGATE \
  --network-configuration "$NETWORK" \
  --overrides "$(cat .work/migrate-overrides.json)" \
  --query 'tasks[0].taskArn' --output text)"
echo "Migration task: $TASK_ARN"

aws ecs wait tasks-stopped --region "$AWS_REGION" --cluster "$ECS_CLUSTER" --tasks "$TASK_ARN"
aws ecs describe-tasks --region "$AWS_REGION" --cluster "$ECS_CLUSTER" --tasks "$TASK_ARN" \
  --query 'tasks[0].{lastStatus:lastStatus,exitCode:containers[0].exitCode,reason:stoppedReason}'
```

The exit code must be `0`. If it is not, read the task's CloudWatch logs:

```bash
MSYS_NO_PATHCONV=1 aws logs describe-log-groups --region "$AWS_REGION" \
  --log-group-name-prefix "/ecs/${APP_NAME}" \
  --query 'logGroups[].logGroupName' --output text
```

## 3. Create the admin user

`ensure_admin` is idempotent and promotes an existing user, which is safer
than `createsuperuser` on reruns. It reads `DJANGO_SUPERUSER_*` from the
environment.

```bash
read -r -p "Admin username [admin]: " ADMIN_USERNAME
ADMIN_USERNAME="${ADMIN_USERNAME:-admin}"
read -r -p "Admin email: " ADMIN_EMAIL
read -r -s -p "Admin password: " ADMIN_PASSWORD; echo

python - "$CONTAINER_NAME" "$ADMIN_USERNAME" "$ADMIN_EMAIL" "$ADMIN_PASSWORD" \
  <<'PY' > .work/admin-overrides.json
import json, sys
container, username, email, password = sys.argv[1:]
print(json.dumps({"containerOverrides": [{
    "name": container,
    "command": ["python", "manage.py", "ensure_admin"],
    "environment": [
        {"name": "DJANGO_SUPERUSER_USERNAME", "value": username},
        {"name": "DJANGO_SUPERUSER_EMAIL", "value": email},
        {"name": "DJANGO_SUPERUSER_PASSWORD", "value": password},
    ],
}]}))
PY

TASK_ARN="$(aws ecs run-task \
  --region "$AWS_REGION" \
  --cluster "$ECS_CLUSTER" \
  --task-definition "$TASK_DEF" \
  --launch-type FARGATE \
  --network-configuration "$NETWORK" \
  --overrides "$(cat .work/admin-overrides.json)" \
  --query 'tasks[0].taskArn' --output text)"
echo "Admin task: $TASK_ARN"

aws ecs wait tasks-stopped --region "$AWS_REGION" --cluster "$ECS_CLUSTER" --tasks "$TASK_ARN"
aws ecs describe-tasks --region "$AWS_REGION" --cluster "$ECS_CLUSTER" --tasks "$TASK_ARN" \
  --query 'tasks[0].{lastStatus:lastStatus,exitCode:containers[0].exitCode,reason:stoppedReason}'

rm -f .work/admin-overrides.json
```

Open `$BACKEND_URL/admin/` and change the password immediately.

> The password is passed in the ECS task override, so it is visible in the
> task metadata for the lifetime of the task. That is acceptable for this
> course project but not for a real production system. Use ECS Exec or a
> secret-reading management command in production.

If you specifically want Django's command, replace the command with
`["python", "manage.py", "createsuperuser", "--noinput"]`. It fails if the
user already exists.

## 4. SES email

SES starts in **sandbox mode**: you can only send to verified addresses until
production access is granted.

### 4.1 Verify the sender

```bash
export SES_FROM_EMAIL="you@example.com"
aws ses verify-email-identity --region "$AWS_REGION" --email-address "$SES_FROM_EMAIL"
aws ses get-identity-verification-attributes --region "$AWS_REGION" \
  --identities "$SES_FROM_EMAIL"
```

Click the link in the verification email. For a domain, use
`aws ses verify-domain-identity --domain example.com` and add the DNS records.

Check sandbox status and quota:

```bash
aws ses get-account-sending-enabled --region "$AWS_REGION"
aws ses get-send-quota --region "$AWS_REGION"
```

Until production access is granted, verify every recipient:

```bash
aws ses verify-email-identity --region "$AWS_REGION" --email-address "recipient@example.com"
```

### 4.2 Create SES SMTP credentials

SES SMTP uses an IAM user's access key plus a derived SMTP password.

```bash
if ! aws iam get-user --user-name "$SES_SMTP_USER_NAME" >/dev/null 2>&1; then
  aws iam create-user --user-name "$SES_SMTP_USER_NAME"
fi

aws iam put-user-policy \
  --user-name "$SES_SMTP_USER_NAME" \
  --policy-name "${APP_NAME}-ses-send" \
  --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Action":["ses:SendEmail","ses:SendRawEmail"],"Resource":"*"}]}'

# Create an access key only if the user has none. If a key already exists and
# you no longer have its secret, delete the old key and create a new one.
if [ "$(aws iam list-access-keys --user-name "$SES_SMTP_USER_NAME" \
  --query 'length(AccessKeyMetadata)' --output text)" = "0" ]; then
  aws iam create-access-key --user-name "$SES_SMTP_USER_NAME" \
    --query 'AccessKey.{AccessKeyId:AccessKeyId,SecretAccessKey:SecretAccessKey}' \
    --output json > .work/ses-key.json
fi

python - <<'PY' > .work/ses-smtp.json
import base64, hashlib, hmac, json, os

# AWS derives the SMTP password with a five-step HMAC chain, NOT a single HMAC.
# https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html
DATE, SERVICE, TERMINAL, MESSAGE, VERSION = (
    "11111111", "ses", "aws4_request", "SendRawEmail", 0x04,
)

key = json.load(open('.work/ses-key.json'))
secret = key['SecretAccessKey']
region = os.environ['AWS_REGION']

def sign(key, msg):
    return hmac.new(key, msg.encode('utf-8'), hashlib.sha256).digest()

signature = sign(("AWS4" + secret).encode('utf-8'), DATE)
signature = sign(signature, region)
signature = sign(signature, SERVICE)
signature = sign(signature, TERMINAL)
signature = sign(signature, MESSAGE)
smtp_password = base64.b64encode(bytes([VERSION]) + signature).decode('utf-8')

print(json.dumps({
    'EMAIL_HOST_USER': key['AccessKeyId'],
    'EMAIL_HOST_PASSWORD': smtp_password,
}))
PY

SMTP_JSON="$(cat .work/ses-smtp.json)"
if aws secretsmanager describe-secret --region "$AWS_REGION" \
  --secret-id "$SES_SECRET_NAME" >/dev/null 2>&1; then
  aws secretsmanager put-secret-value --region "$AWS_REGION" \
    --secret-id "$SES_SECRET_NAME" --secret-string "$SMTP_JSON"
else
  aws secretsmanager create-secret --region "$AWS_REGION" \
    --name "$SES_SECRET_NAME" \
    --description "CivicConnect SES SMTP credentials" \
    --secret-string "$SMTP_JSON" \
    --tags Key=Project,Value=civicconnect
fi

rm -f .work/ses-key.json .work/ses-smtp.json
export SES_SECRET_ARN="$(aws secretsmanager describe-secret --region "$AWS_REGION" \
  --secret-id "$SES_SECRET_NAME" --query ARN --output text)"
echo "SES secret: $SES_SECRET_ARN"
```

### 4.3 Add SES to the backend

Re-run **section 1** with `SES_FROM_EMAIL` and `SES_SECRET_ARN` exported. The
script adds `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USE_TLS`,
`DEFAULT_FROM_EMAIL`, `CONTACT_EMAIL`, and the two secret references
(`EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`), then redeploys.

The app sends email in three places:

- `POST /api/auth/register/` → six-digit verification code
- `POST /api/auth/contact/` → `CONTACT_EMAIL`
- Admin deletes a complaint → the complaint author's email

`REQUIRE_EMAIL_VERIFICATION` is now independent of the SMTP settings: it turns
on only when you export `REQUIRE_EMAIL_VERIFICATION=True` before re-running
section 1. That lets a sandbox deployment send mail first and enforce
verification later. Admins and staff are exempt, so a locked-out account can
always be recovered through `ensure_admin`.

In sandbox mode every **recipient** must also be verified. To smoke test
verification, verify the test user's address first:

```bash
aws ses verify-email-identity --region "$AWS_REGION" \
  --email-address "tester@example.com"
```

## 5. Smoke test

```bash
echo "Health:   $BACKEND_URL/health/"
echo "API:      $BACKEND_URL/api/health/"
echo "Admin:    $BACKEND_URL/admin/"
echo "Frontend: $FRONTEND_URL"

curl -fsS "$BACKEND_URL/health/"; echo
curl -fsS "$BACKEND_URL/api/health/"; echo
curl -fsS -o /dev/null -w 'frontend HTTP %{http_code}\n' "$FRONTEND_URL"
```

Then, in a browser:

1. Open `$FRONTEND_URL`.
2. Register a normal user. The form switches to the six-digit code panel and
   the code arrives by email (check the recipient is SES-verified).
3. Enter the code; the account is verified and logs in automatically.
4. Submit a complaint with an image.
5. Confirm the API response's `image` URL contains `X-Amz-Signature` (the
   bucket is private; the URL is time-limited).
6. Open the image URL and confirm it renders.
7. Confirm the object exists in S3:

   ```bash
   aws s3 ls "s3://$BUCKET_NAME/complaints_images/"
   ```

8. Log out, log back in with the verified account, and confirm it works.
9. Open `$BACKEND_URL/admin/` and log in with the admin account.
10. Submit the contact form and confirm the email arrives at `CONTACT_EMAIL`
    (verify the recipient first if SES is still in the sandbox).
11. As admin, delete a complaint with a reason and confirm the author receives
    the notification email.

Container logs:

```bash
MSYS_NO_PATHCONV=1 aws logs describe-log-groups --region "$AWS_REGION" \
  --log-group-name-prefix "/ecs/${APP_NAME}" \
  --query 'logGroups[].logGroupName' --output text

# Replace with the group printed above:
MSYS_NO_PATHCONV=1 aws logs tail "/ecs/${BACKEND_SERVICE_NAME}" --region "$AWS_REGION" --follow
```

## 6. Redeploy after a code change

Backend:

```bash
./01-ecr.sh backend
source ./config.sh
# Re-run section 1's merge, but also set:
#   container["image"] = os.environ["BACKEND_IMAGE"]
# in the Python block before writing .work/backend-update.json.
```

Frontend (the API URL is baked at build time, so pass the backend URL):

```bash
./01-ecr.sh frontend "$BACKEND_URL"
source ./config.sh
```

Then update the frontend service with the new `FRONTEND_IMAGE`:

```bash
python - <<'PY' > .work/frontend-update.json
import json, os
service_arn = os.environ["FRONTEND_SERVICE_ARN"]
print(json.dumps({
    "serviceArn": service_arn,
    "primaryContainer": {
        "image": os.environ["FRONTEND_IMAGE"],
        "containerPort": 3000,
        "environment": [
            {"name": "PORT", "value": "3000"},
            {"name": "HOSTNAME", "value": "0.0.0.0"},
        ],
    },
}, indent=2))
PY
aws ecs update-express-gateway-service \
  --region "$AWS_REGION" --cli-input-json "$(cat .work/frontend-update.json)"
```
