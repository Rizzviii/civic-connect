# CivicConnect on AWS

Deployment assets for the Django backend and Next.js frontend.

## Architecture

| Component | AWS service |
|---|---|
| Django API | Gunicorn on EC2 (Amazon Linux 2023, `t3.micro`) |
| Next.js frontend | `next start` on the same EC2 instance |
| Reverse proxy | nginx on port 80 |
| Database | PostgreSQL 15 on the instance (20 GB gp3 volume) |
| Complaint images | S3 bucket, public read on the `media/` prefix |
| Stable address | Elastic IP |
| Secrets | `/opt/civicconnect/backend/.env` (mode 600) |
| Bootstrap logs | `/var/log/civicconnect-boot.log` |
| Service logs | `journalctl -u civicconnect-backend` / `-u civicconnect-frontend` |

Everything runs on one instance to keep the cost near **$10–13/month**
(`t3.micro` + 20 GB EBS + public IPv4). A new AWS account's free tier may
cover most of it.

nginx routes by path on the same origin:

```
/            -> Next.js  127.0.0.1:3000
/api/        -> Gunicorn 127.0.0.1:8000
/admin/      -> Gunicorn 127.0.0.1:8000
/static/     -> /opt/civicconnect/backend/staticfiles
```

## Prerequisites

1. AWS CLI v2 installed and authenticated:

   ```powershell
   aws login
   # or
   aws configure
   ```

2. Confirm the identity:

   ```powershell
   aws sts get-caller-identity
   ```

3. A **default VPC** in the target region.
4. Permission to create EC2, IAM, S3, and SSM resources (root or
   `AdministratorAccess` is simplest for a course project).

If `aws login` fails with `TOKEN_EXPIRED`, the browser still has an old AWS
console session. Run `aws login --remote` instead: it prints a URL and asks
for a code without opening a browser. Open the URL in a private/incognito
window, sign in, and paste the code. Access keys via `aws configure` are a
reliable fallback.

If you are using an **AWS Academy / Vocareum lab**, use the temporary CLI
credentials from the lab: *AWS Details → AWS CLI → Show*, then copy the
`[default]` block into `C:\Users\PC\.aws\credentials`.

## Deploy

```powershell
# From the repository root
.\aws\deploy.ps1
```

The script:

1. Creates an S3 bucket for uploaded images.
2. Creates an IAM role/instance profile for S3 + SSM access.
3. Creates a security group (HTTP from anywhere, SSH from your current IP).
4. Allocates an Elastic IP.
5. Packages the backend and frontend, uploads the bundle to S3.
6. Launches an Amazon Linux 2023 instance that installs PostgreSQL, Python,
   Node.js 22, nginx, and builds/runs both apps.
7. Waits for `http://<elastic-ip>/api/health/` to return `{"status": "ok"}`.
8. Prints the frontend URL, admin URL, and generated admin password.

Useful parameters:

```powershell
.\aws\deploy.ps1 -Region us-west-2
.\aws\deploy.ps1 -InstanceType t3.small   # 2 GB RAM, faster Next.js build
.\aws\deploy.ps1 -NamePrefix civicconnecttest
.\aws\deploy.ps1 -LoadInitialData         # import fixtures\initial_data.json once
```

If PowerShell blocks the script:

```powershell
powershell -ExecutionPolicy Bypass -File .\aws\deploy.ps1
```

The first boot usually takes **5–20 minutes** (the Next.js build dominates).
On a 1 GB instance the script creates a 2 GB swap file automatically.

## After deployment

1. Open `http://<elastic-ip>/api/health/` and confirm
   `{"status": "ok", "database": "ok"}`.
2. Open `http://<elastic-ip>/` and test registration/login.
3. Open `http://<elastic-ip>/admin/` with the generated credentials and change
   the password immediately.
4. Upload a complaint image and confirm the URL points at
   `https://<bucket>.s3.<region>.amazonaws.com/media/...`.

Email uses Django's console backend by default (messages go to the service
log). To enable SMTP, edit `/opt/civicconnect/backend/.env` on the instance and
restart the backend:

```bash
sudo -u ec2-user nano /opt/civicconnect/backend/.env
sudo systemctl restart civicconnect-backend
```

## Redeploy after code changes

```powershell
.\aws\update.ps1
```

This repackages the sources, uploads them to S3, and runs
`aws/update.sh` through SSM. The database, `.env` secrets, and S3 media are
preserved.

## Logs and troubleshooting

```powershell
# First-boot log
ssh -i .\aws\keys\<key>.pem ec2-user@<elastic-ip> "sudo tail -n 200 /var/log/civicconnect-boot.log"

# Service logs
ssh -i .\aws\keys\<key>.pem ec2-user@<elastic-ip> "sudo journalctl -u civicconnect-backend -n 100 --no-pager"
ssh -i .\aws\keys\<key>.pem ec2-user@<elastic-ip> "sudo journalctl -u civicconnect-frontend -n 100 --no-pager"
ssh -i .\aws\keys\<key>.pem ec2-user@<elastic-ip> "sudo tail -n 100 /var/log/nginx/error.log"
```

Common issues:

- **Health check times out** — read the first-boot log. The deploy script tries
  to fetch it through SSM automatically.
- **502 from nginx** — the backend or frontend unit is not running; check
  `journalctl`.
- **Frontend calls `localhost`** — `NEXT_PUBLIC_API_URL` is baked at build time.
  Run `.\aws\update.ps1` after changing the Elastic IP or URL.
- **Images 404** — confirm the bucket policy allows `media/*` and that
  `AWS_STORAGE_BUCKET_NAME` is set in `.env`.
- **SSH permission denied** — the security group only allows your IP at deploy
  time. Add the new IP in the EC2 console if it changed.

## Teardown

```powershell
.\aws\teardown.ps1
```

Deletes the tagged instance, Elastic IP, security group, key pair, IAM
role/profile, and the S3 bucket (including images). The database lives on the
instance volume, so it is deleted too.

## Security trade-offs

This is a course-project deployment, not a hardened production environment:

- **HTTP only.** There is no TLS because no domain was configured. Add a
  domain + ACM/ALB or Caddy with Let's Encrypt before storing real data.
- The S3 `media/` prefix is publicly readable so complaint images render
  without signed URLs.
- PostgreSQL listens on localhost only and is not exposed to the internet.
- Secrets live in `/opt/civicconnect/backend/.env` (mode 600) and in EC2
  user-data. Anyone with account access can read them. Move them to SSM
  Parameter Store or Secrets Manager for production.
- SSH is restricted to the public IP detected at deploy time.
- The instance runs both apps and the database; a crash or reboot affects
  everything. For production, split the database into RDS and run the apps on
  App Runner or ECS.

## Cost notes

- `t3.micro` on-demand: about $7.50/month.
- 20 GB gp3 EBS: about $1.60/month.
- Public IPv4 address: about $3.60/month.
- S3 storage/requests: pennies for this workload.
- Total: roughly **$10–13/month** after any free-tier credit.
- Run `.\aws\teardown.ps1` when the project is graded to stop billing.
