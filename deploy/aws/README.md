# CivicConnect AWS deployment

Two container images, one RDS PostgreSQL database, one private S3 bucket, and
two ECS Express Mode services. Region defaults to `ap-south-1` (see the region
note below — this account must use `ap-southeast-2`).

```
Browser
   |
   v
ECS Express (frontend, :3000)  --->  ECS Express (backend, :8000)  --->  RDS PostgreSQL
                                          |            |
                                          |            +--> S3 (private, signed URLs)
                                          +--> SES SMTP
                                          +--> Secrets Manager (secret key, DB URL, SMTP)
                                          +--> CloudWatch Logs
```

## What exists

| Service | Purpose |
| --- | --- |
| ECR | `civicconnect-backend`, `civicconnect-frontend` |
| ECS Express Mode | `civicconnect-backend`, `civicconnect-frontend` (Fargate, ALB, HTTPS) |
| RDS PostgreSQL | `civicconnect-db`, `db.t4g.micro`, private, RDS-managed master password |
| S3 | `civicconnect-media-<account>-<suffix>`, private, SSE-S3 |
| IAM | task role (S3 only), execution role (ECR/Logs/Secrets), infrastructure role |
| Secrets Manager | `civicconnect/django-secret-key`, `civicconnect/database-url`, `civicconnect/ses-smtp` |
| SES | SMTP user `civicconnect-ses-smtp`, sandbox by default |
| CloudWatch | `/ecs/civicconnect-*` log groups |

Not created (only on request): AWS Budgets alert, Amplify Hosting.

## Application behaviour in AWS

- Registration emails a six-digit code. Once SES is configured,
  `REQUIRE_EMAIL_VERIFICATION=True` blocks login until the code is entered;
  staff/admin accounts are exempt. `POST /api/auth/verify-email/` and
  `POST /api/auth/resend-verification/` back the auth page's code panel.
- Codes expire after 15 minutes, allow five attempts, and are single-use.
- The frontend never receives the code; it only posts the code the user typed.

## Region (important for this AWS account)

`AWS_REGION` defaults to `ap-south-1`, but deployment runs in
`ap-southeast-2`. The new account (`137988676747`) is still in an organization
(`o-94ywe6t8hg`) whose SCP `p-rom8jvbj` explicitly denies the deployment
services outside `ap-southeast-2`; re-verified on 2026-12-09 with read-only
calls (`ec2:DescribeVpcs`, `ecr:DescribeRepositories` in `ap-south-1` both
denied). IAM is allowed globally.

So before running anything, pick the allowed region:

```bash
export AWS_REGION=ap-southeast-2
```

Every script reads `AWS_REGION`, and `config.sh` records it in `.state.env`, so
later shells and scripts keep using it. Nothing in the scripts assumes
`ap-south-1`.

## Cost control (student credits)

The stack is deliberately small. Approximate `ap-southeast-2` prices while it
is running 24/7:

| Resource | Size | Approx. cost |
| --- | --- | --- |
| Fargate backend | 0.5 vCPU / 1 GB | ~$0.60/day |
| Fargate frontend | 0.25 vCPU / 0.5 GB | ~$0.30/day |
| RDS PostgreSQL | `db.t4g.micro`, 20 GB gp3 | ~$0.50/day |
| ALB (shared by both Express services, host-based routing) | 1 × + LCU | ~$0.60/day |
| Secrets Manager | 3 secrets | ~$0.04/day |
| S3, SES, CloudWatch | tiny, 14-day log retention | <$0.05/day |
| **Total while running** | | **~$2.0/day** |

A one-hour demo costs about **$0.10–0.15**. The task sizes above are the
minimum that comfortably runs Django and Next.js; they are already reduced
from the first deployment (was 1 vCPU/2 GB + 0.5 vCPU/1 GB).

To stop spending between sessions without rebuilding everything:

```bash
# pause database compute (storage still billed; restarts automatically after 7 days)
aws rds stop-db-instance --region "$AWS_REGION" --db-instance-identifier civicconnect-db

# resume before the demo
aws rds start-db-instance --region "$AWS_REGION" --db-instance-identifier civicconnect-db
```

Set `scalingTarget.minTaskCount` to `0` if you want the services to scale to
zero when idle; the shared load balancer still bills. After grading, run
`./teardown.sh` to delete everything.

We do **not** create AWS Budgets, WAF, NAT gateways, or extra environments.

## Order

Run from `deploy/aws` in Git Bash:

```bash
source ./config.sh
./01-ecr.sh all          # create repos, build+push images (frontend uses a placeholder API URL)
./02-s3.sh               # private bucket
./03-rds.sh              # private PostgreSQL (5-15 min)
./04-iam.sh              # three roles
./04b-platform.sh        # ECS cluster + CloudWatch log groups
./05-secrets.sh          # DJANGO_SECRET_KEY + DATABASE_URL
# then follow 06-ecs-express.md (creates both services)
# then follow 07-post-deploy.md (migrate, admin, SES, smoke test)
```

`01-ecr.sh` can build a frontend image before the backend exists, but the URL
it bakes in is only a guess. Express Mode assigns a **generated** hostname
(`https://ci-<hash>.ecs.<region>.on.aws`), so `06-ecs-express.md` rebuilds the
frontend with the real backend endpoint and pushes it again before creating
the frontend service. `NEXT_PUBLIC_API_URL` is compiled into the browser
bundle, so a rebuild is the only way to change it.

## State

Scripts record generated values (bucket name, RDS endpoint, ARNs, image tags,
region) in `deploy/aws/.state.env`. `config.sh` matches the service names there
and rewrites a key instead of duplicating it, so the scripts are safe to rerun.
`.state.env` contains no secrets and is gitignored.

## Idempotency

Every create step checks for the resource first. Re-running a script either
reports "exists" or updates in place. Two known non-idempotent spots:

- `01-ecr.sh` pushes a new image tag each run (timestamp). That is intended.
- `05-secrets.sh` regenerates `DJANGO_SECRET_KEY` on every run, which
  invalidates existing sessions. Skip it on reruns unless you mean to rotate.

## Safety

- No secrets are written to disk, images, or git. `DATABASE_URL` is built
  from the RDS-managed master password inside the shell and stored only in
  Secrets Manager.
- The S3 bucket blocks all public access. Images are served through
  time-limited signed URLs.
- RDS is not publicly accessible. Port 5432 is opened only to the backend
  task's security group, and only after the service exists.
- The task role can only read/write objects in the one media bucket.
- RDS manages the master password and rotates it on a schedule. When it does,
  the `DATABASE_URL` secret goes stale. Re-run `05-secrets.sh`, then redeploy
  the backend with the updated secret to pick up the new password.

## Teardown

```bash
./teardown.sh              # prompts before each delete
./teardown.sh --keep-data  # keep RDS and S3
```

RDS and S3 cost money while they exist, so run teardown when the assignment
is graded.

## Troubleshooting

**`docker login` fails with `error saving credentials ... The stub received bad
data`.** Docker Desktop's `credsStore` helper is broken on this machine. Do not
run `docker login`; run `./01-ecr.sh` instead. It writes
`base64("AWS:<token>")` into `deploy/aws/.work/docker/config.json`
(gitignored, token expires in 12 h), copies `~/.docker/contexts` there so the
`desktop-linux` endpoint still resolves, and uses that directory for
`docker push` only. Builds keep the normal Docker config so buildx still finds
its builder.

**Express service is `ACTIVE` but the URL is dead (`curl` / DNS `000`,
`NXDOMAIN`).** `ACTIVE` only means the request was accepted. The ALB takes a
few minutes to provision and tasks take another minute to start. Check
`aws ecs describe-services --cluster default --services <name> --query
'services[0].runningCount'` and
`aws elbv2 describe-load-balancers --query 'LoadBalancers[].State.Code'`.
`06-ecs-express.md` now waits for `runningCount >= 1` before reading the URL.
In this account the public `ci-…on.aws` record took about 8 minutes to appear
even though the ALB was already serving.

**The `ci-…` hostname resolves via `dns.google`/Cloudflare DoH but not from
this PC.** The local resolver caches the earlier `NXDOMAIN`. Run
`Clear-DnsClientCache`, wait for the record's 60 s TTL, or check with
`curl --resolve <host>:443:<ALB-IP> https://<host>/health/`. If it still
fails, set the adapter's DNS to `1.1.1.1` or use another network.

**Git Bash rewrites `/ecs/...` arguments** into `C:/Program Files/Git/ecs/...`.
Prefix any AWS call that takes a leading-slash value with `MSYS_NO_PATHCONV=1`.
The scripts and runbook blocks already do.

## Local development is unchanged

Nothing here is required for local work. Without the AWS environment
variables the backend uses SQLite, the console email backend, and the local
filesystem for media. `run_civic_connect.bat` still works.

## Legacy

`aws/` (EC2 scripts) and `azure/` are the older deployment attempts. They are
not used by this deployment and are left untouched.
