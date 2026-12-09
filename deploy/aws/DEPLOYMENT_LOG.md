# Deployment log — CivicConnect on AWS

Chronological record of what changed, in which file, and why. Newest work at the
bottom. Region for everything below: **`ap-southeast-2`** (the account's SCP
denies other regions).

Account history: the first AWS account (`108231496338`) was suspended
mid-deployment and everything in it became unreachable. The stack was rebuilt
from scratch in account **`137988676747`** on 2026-12-09. Resource IDs in
`deploy/aws/.state.env` are from the new account only.

---

## Phase 1 — make Django production-safe (no AWS account needed)

| File | Change | Why |
| --- | --- | --- |
| `civic-connect-backend/config/settings.py` | `DJANGO_DEBUG` defaults to `False`; startup check refuses to boot in production with the dev secret; `DATABASE_URL` parsed with `dj-database-url`, SQLite when unset | Prevent a deployed instance running with DEBUG on or a guessable key, and keep `manage.py runserver` working locally |
| `config/settings.py` | `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS` all from env, comma-split | Express Mode hostnames are generated, so they cannot be hardcoded |
| `config/middleware.py` + `settings.py` | `HealthCheckMiddleware` first in `MIDDLEWARE`, serving `/health/` before host validation | The ALB health check sends the container IP as `Host`, which Django would reject with 400 |
| `config/settings.py` | WhiteNoise manifest storage only when `DEBUG=False`; `USE_X_FORWARDED_HOST=True` | Serve static files from the container; trust the ALB's forwarded host |
| `config/settings.py` | S3 storage with `AWS_QUERYSTRING_AUTH=True`, `AWS_QUERYSTRING_EXPIRE=3600`; filesystem storage when bucket env absent | Bucket is private; images are served as one-hour signed URLs; local dev needs no AWS |
| `.env.example`, `run_civic_connect.bat` | Documented new vars; local run still sets SQLite + console email | Keep the "double-click to run" developer flow working |

Result: `python manage.py test` — 12/12 pass at that point.

## Phase 2 — frontend buildable as a container

| File | Change | Why |
| --- | --- | --- |
| `civic-connect-frontend/next.config.ts` | `output: "standalone"` | `node server.js` runs without `node_modules`, shrinking the image |

## Phase 3 — containers

| File | Change | Why |
| --- | --- | --- |
| `civic-connect-backend/Dockerfile` | `python:3.13-slim`, pip install, `collectstatic` at build time with a throwaway key, gunicorn on `:8000`, 3 workers | Real WSGI server, no build toolchain needed (wheels only) |
| `civic-connect-frontend/Dockerfile` | 3-stage (`deps` → `builder` → `runner`), `NEXT_PUBLIC_API_URL` as build arg, non-root `nextjs` user, `:3000` | `NEXT_PUBLIC_*` is inlined at build time, so the API URL must be a build arg; smaller, safer runtime image |
| `civic-connect-backend/.dockerignore`, `civic-connect-frontend/.dockerignore` | Exclude `.env`, `db.sqlite3`, `media/`, `__pycache__/`, `node_modules/`, `.next/` | No secrets or local data in image layers |
| `docker-compose.yml` (repo root) | Local-only stack for testing the two images | Reproduce the cloud topology without AWS |
| `.gitignore` (repo root) | Ignore `.env`, `db.sqlite3`, `media/`, caches, `node_modules`, `.next`, `deploy/aws/.work`, `deploy/aws/.state.env` | Keep secrets and generated state out of version control |

Images built and run locally: register → login → complaint + image upload passed.

## Phase 4 — deploy scripts (`deploy/aws/`)

| File | Purpose |
| --- | --- |
| `config.sh` | Single source of names; loads/saves `.state.env`; `set_state` rewrites a key instead of appending |
| `01-ecr.sh` | Creates ECR repos, 14-day untagged-image lifecycle, builds `--platform linux/amd64`, pushes; frontend takes the backend URL as an argument |
| `02-s3.sh` | Private bucket: public-access block, SSE-S3, project tag |
| `03-rds.sh` | DB subnet group, dedicated SG, private `db.t4g.micro` with RDS-managed master password |
| `04-iam.sh` | Task / execution / infrastructure roles with least privilege |
| `04b-platform.sh` | Shared `default` ECS cluster + the two CloudWatch log groups (Express does not create them, and the execution role cannot) |
| `05-secrets.sh` | Stores the Django key and the assembled `DATABASE_URL`; reads the RDS password in memory only |
| `06-ecs-express.md` | Creates both Express services, polls, reads back the generated URLs, opens RDS ingress |
| `07-post-deploy.md` | URL fix + redeploy, migrations task, admin user, SES setup, smoke test |
| `teardown.sh` | Reverse-order deletion with prompts, for credit control |
| `README.md` | Order, architecture, region constraint, cost table, troubleshooting |

All scripts are idempotent: they check for an existing resource before creating.

## Email verification feature (needed before SES smoke test)

| File | Change | Why |
| --- | --- | --- |
| `accounts/models.py` | `User.is_email_verified`, `EmailVerification` model | Persist verification state and one-time codes |
| `accounts/verification.py` | 6-digit code, 15-min TTL, 5 attempts, single use | Cheap to type, short-lived, brute-force bounded |
| `accounts/views.py`, `accounts/urls.py` | `RegisterView` sends the code, `VerifyEmailView`, `ResendVerificationView`, `EmailNotVerified` (403) | Registration must not grant login until verified |
| `accounts/migrations/0005_…` | Adds the field + table | Schema |
| `src/app/auth/page.tsx` | Code-entry panel calling verify/resend | The user has to be able to type the code |
| `REQUIRE_EMAIL_VERIFICATION` | Default `False`; switched on in AWS only after SES works | Enabling it before SES exists would lock every account out |

Tests: 21/21 backend pass; frontend `tsc --noEmit` and `npm run build` clean.

---

## Phase 5 — deployment in the new account (2026-12-09)

### Pre-flight
- `aws sts get-caller-identity` → account `137988676747`, role `AccountFullAccessRole`.
- Read-only probe: `ap-south-1` denied by SCP `p-rom8jvbj` (same restriction as the old account); `ap-southeast-2` allowed.
- New account was empty: no ECR, RDS, ECS, bucket, secrets, roles, log groups, SES identities, ALBs.
- `deploy/aws/.state.env` reset to `AWS_REGION=ap-southeast-2`; the old account's IDs were backed up to `%TEMP%\civicconnect-old-account-state.env` because they are invalid here.

### Cost/region documentation
| File | Change | Why |
| --- | --- | --- |
| `README.md` | Region section rewritten for the new account/SCP; added cost table, pause/teardown guidance; spec numbers no longer describe the old account | Point-in-time docs were wrong for this account |
| `06-ecs-express.md` | Backend `1024/2048 → 512/1024`; frontend `512/1024 → 256/512` | Cuts Fargate cost roughly in half; still enough for Django/Next.js |
| `06-ecs-express.md` | After `ACTIVE`, poll `runningCount >= 1` for both services | Discovered during this deployment: Express reports `ACTIVE` while the ALB is still `provisioning`, 0 tasks run, and the `ci-…on.aws` name does not resolve. `ACTIVE` alone is not readiness |

### Steps executed
| Step | Command | Result |
| --- | --- | --- |
| 1 | `./01-ecr.sh backend` | Repo `civicconnect-backend`; image `20261209102829`, 96.6 MB, `linux/amd64` |
| 2 | `./02-s3.sh` | Bucket `civicconnect-media-137988676747-738770`, private, AES256, tags verified |
| 3 | `./03-rds.sh` | `civicconnect-db`, `db.t4g.micro`, 20 GB gp3, PostgreSQL 18.3, **not public**, SG `sg-08b257442d46b8e3f`, `available` |
| 4 | `./04-iam.sh` | Three roles + `civicconnect-backend-s3`, `civicconnect-ecs-secrets`; attachments verified |
| 4b | `./04b-platform.sh` | ECS cluster `default` ACTIVE; both log groups with 14-day retention |
| 5 | `./05-secrets.sh` | `civicconnect/django-secret-key` (86 chars), `civicconnect/database-url` (verified parse: `civic@…:5432/civic?sslmode=require`, password never printed) |
| 6a | `06` §1 | Backend Express service **ACTIVE**, URL `https://ci-68e11511c7464f0fb4ff2384811f1d56.ecs.ap-southeast-2.on.aws` |
| 6b | `06` §2 | RDS SG rule `sgr-087220d2a87d35c33`: 5432 from `sg-0bb6fe4920bcf9645` (the backend task ENI's SG) only |
| 7a | `07` §2 | Migration task exit `0`; every migration applied (`accounts.0005`, `complaints`, `donations`, `volunteers`, `sessions`) |
| 7c | `07` §3 | `ensure_admin` exit `0`: administrator `admin` created (`admin@civicconnect.local`, generated password, to be changed on first login) |
| 6c | `./01-ecr.sh frontend <backend URL>` | Repo `civicconnect-frontend`; image `20261209105634` with `NEXT_PUBLIC_API_URL=…/api` baked in |
| 6d | `06` §4 | Frontend Express service **ACTIVE**, URL `https://ci-e7d59cfa3d284db8b7c45548eb205d5c.ecs.ap-southeast-2.on.aws`, target `172.31.8.130:3000` healthy, HTTP 200 |
| 7b | `07` §1 | Backend updated with the real frontend URL: `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`, `DJANGO_ALLOWED_HOSTS` |
| 8 | rebuild `./01-ecr.sh backend` + image update | `settings.py`: `AWS_S3_ENDPOINT_URL` pinned to `https://s3.<region>.amazonaws.com`; image `20261209111525`; signed image URL now **200** |
| 9 | SES identity | `civicconnect.pk@gmail.com` verified (`Success`); account confirmed in sandbox (200/day, 1/s) |
| 10 | SES SMTP user + secret + backend update | `civicconnect-ses-smtp` IAM user (send-only), derived SMTP password in `civicconnect/ses-smtp`, SMTP env added, `REQUIRE_EMAIL_VERIFICATION` left `False` (hybrid mode) |
| 11 | SMTP credential fix | SMTP password must be the five-step HMAC chain (`11111111 → region → ses → aws4_request → SendRawEmail`), not a single HMAC. Verified with a real `smtplib` login, secret replaced, old key deleted, task restarted |

### SES decision: hybrid

The user chose "verification off now, on later": SMTP configured and sending from a
verified sandbox identity, but `REQUIRE_EMAIL_VERIFICATION=False` so nobody is
locked out before the demo. A production-access request is prepared but **not
submitted** (no domain owned, so approval is unlikely). To flip later: export
`REQUIRE_EMAIL_VERIFICATION=True` and re-run `07` §1; no rebuild needed.

To support this, `06` and `07` now read `REQUIRE_EMAIL_VERIFICATION` from its own
environment variable instead of inferring it from `SES_FROM_EMAIL`.

### End-to-end smoke test (no SES yet)

`node smoke.mjs` against the live URLs, repeated after the S3 fix:

| Step | Result |
| --- | --- |
| `POST /api/auth/register/` | 201, `verification_required:false` until SES is configured |
| `POST /api/auth/login/` | 200, JWT access/refresh |
| `POST /api/complaints/` multipart + PNG | 201, object written to S3 |
| signed image URL | host `s3.ap-southeast-2.amazonaws.com`, `X-Amz-Signature`, **200**, bytes returned |
| `GET /auth/profile/` | 200 |
| `GET /api/health/` | `{"status":"ok","database":"ok"}` |

Test users created: `smoke96511390`, `smoke97496649` (`@example.com`, unverified;
they will be locked out once `REQUIRE_EMAIL_VERIFICATION=True`).

### Email verification smoke test (SES live)

With SMTP configured and `REQUIRE_EMAIL_VERIFICATION=False`:

1. `POST /api/auth/register/` (`emailtest01041988`, `civicconnect.pk@gmail.com`) → 201.
2. Real six-digit code delivered to the Gmail inbox by SES (sandbox, verified identity).
3. `POST /api/auth/verify-email/` with that code → 200, `is_email_verified: true`.
4. `POST /api/auth/login/` → 200, `is_email_verified: true`.

The full loop register → email → verify → login therefore works before production
access. Only the verified address can receive mail until the sandbox is lifted.

### Problems hit and fixes (this session)

| Symptom | Cause | Fix |
| --- | --- | --- |
| `docker_engine` pipe not found | Docker Desktop was stopped | Started it, waited for the daemon |
| `The stub received bad data` on `docker login` | Docker Desktop `credsStore: desktop` is broken on this machine | `01-ecr.sh` writes `base64("AWS:<token>")` into a project-local config and passes `DOCKER_CONFIG` to `docker push` only |
| `no builder "desktop-linux"` | The project-local config had no contexts, so buildx could not find its builder | Copy `~/.docker/contexts` into the local config as well |
| `syntax error near unexpected token '('` | An apostrophe in a comment inside a single-quoted Python snippet | Replaced the snippet with a `<<'PY'` heredoc and removed the apostrophe |
| `ACTIVE` but DNS `NXDOMAIN`, `/health/` `000` | Poll stopped too early; ALB still provisioning, 0 tasks | Added the `runningCount` wait to `06`; verified the container directly (task `RUNNING`, target `healthy`, ALB `200` with the `Host` header) |
| `/api/health/` stays 400 after the URL update | Two deployments alive during the replace; the old task still answered | `07` now waits until exactly one deployment remains and PRIMARY is fully running |
| Signed image URL `400 AuthorizationQueryParametersError` | django-storages signed for `ap-southeast-2` but boto3 emitted the global `s3.amazonaws.com` host | `AWS_S3_ENDPOINT_URL` pinned to `https://s3.<region>.amazonaws.com` in `settings.py`; rebuild + image update |
| SES SMTP `535 Authentication Credentials Invalid` even with a fresh key | The SMTP password was derived with one HMAC; AWS uses a five-step chain (`11111111 → region → ses → aws4_request → SendRawEmail`) | Full chain in `07` and the setup script; login verified before storing the secret; old access key deleted |
| Secrets Manager `create-secret` rejected `Tags[0].value` | Tag keys are case-sensitive (`Key=`, `Value=`) | Fixed in the script; the runbook already used the correct case |

### Verified state at the time of writing
- Backend task `RUNNING`, target group reports `healthy`, ALB reachable.
- Public `ci-…on.aws` DNS record not resolvable yet — AWS-side propagation, not an app fault.
- RDS 5432 still closed (migrations and ingress deliberately not done yet).
- `/api/health/` will stay 400 until `07` rewrites `ALLOWED_HOSTS` with the real host.

## Still to do (each needs approval)

1. Open RDS 5432 to the backend service's security group only.
2. Build/push the frontend with the real backend URL, create the frontend service.
3. `07`: rewrite host/CORS/CSRF with the real URLs and redeploy; run migrations as a one-off ECS task; create the admin user.
4. SES: verify the sender and demo recipient, create SMTP credentials, store them, redeploy with `REQUIRE_EMAIL_VERIFICATION=True`.
5. End-to-end smoke test, then `./teardown.sh` (or stop RDS) after grading.
