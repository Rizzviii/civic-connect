# CivicConnect on Azure

Deployment assets for the Django backend and Next.js frontend.

## Architecture

| Component | Azure service |
|---|---|
| Django API | App Service (Linux, Python 3.13) |
| Next.js frontend | App Service (Linux, Node 22 LTS) |
| Database | PostgreSQL Flexible Server (Burstable B1ms, 32 GB) |
| Complaint images | Blob Storage container `media` |
| TLS / hostname | App Service managed `*.azurewebsites.net` + HTTPS-only |
| Secrets | App Service settings (generated per deployment) |
| Logs | App Service log stream (`az webapp log tail`) |

Both web apps share one B1 Linux App Service plan to keep cost down.

## Prerequisite: an enabled subscription

Azure for Students subscriptions become **read-only** when the offer expires.
This one expired on **2026-11-08**, and Azure CLI reports:

```
NotAllowed: Your subscription cannot be enabled since your offer has expired.
Upgrade your subscription to a pay as you go account.
```

Fix it in the Azure Portal → **Subscriptions** → **Azure for Students**:

1. **Upgrade** to Pay-As-You-Go (requires a payment method), or
2. **Renew** at <https://aka.ms/azureforstudents> if you are still an eligible student.

Then confirm:

```powershell
az account show --query "{name:name,state:state}" -o table
```

`state` must be `Enabled` before running the deployment.

## Deploy

```powershell
# From the repository root
.\azure\deploy.ps1
```

The script prompts for a PostgreSQL admin password, then creates the resource
group, database, storage, plan, and both web apps, and deploys the code.

Useful parameters:

```powershell
.\azure\deploy.ps1 -Location westeurope -AppServiceSku B1
.\azure\deploy.ps1 -ResourceGroup rg-civic-connect-test -NamePrefix civicconnecttest
.\azure\deploy.ps1 -SkipDeploy   # infrastructure only
.\azure\deploy.ps1 -LoadInitialData   # one-time import of fixtures\initial_data.json
```

`-LoadInitialData` imports the users/donations exported from the local SQLite
database (`civic-connect-backend/fixtures/initial_data.json`) once, tracked by
`/home/data/.initial_data_loaded` on the App Service instance. Regenerate the
fixture from the backend directory with:

```powershell
python manage.py dumpdata accounts complaints donations volunteers `
  --natural-foreign --natural-primary --indent 2 `
  --output fixtures\initial_data.json
```

If PowerShell blocks the script:

```powershell
powershell -ExecutionPolicy Bypass -File .\azure\deploy.ps1
```

## After deployment

1. Open `https://<backend>.azurewebsites.net/api/health/` and confirm
   `{"status": "ok", "database": "ok"}`.
2. Open the frontend URL and test login/registration.
3. Log in to `https://<backend>.azurewebsites.net/admin/` with the generated
   admin credentials printed by the script. Change the password immediately.
4. Upload a complaint image and confirm it is served from
   `https://<storage>.blob.core.windows.net/media/...`.
5. If you need email (contact form / complaint removal), set these backend
   app settings with a real SMTP provider:

   ```
   EMAIL_HOST=smtp.example.com
   EMAIL_PORT=587
   EMAIL_USE_TLS=True
   EMAIL_HOST_USER=...
   EMAIL_HOST_PASSWORD=...
   DEFAULT_FROM_EMAIL=noreply@yourdomain.com
   ```

   Without them, email is written to the App Service log instead of being sent.

## Logs and troubleshooting

```powershell
az webapp log tail --name <backend-app> --resource-group rg-civic-connect
az webapp log tail --name <frontend-app> --resource-group rg-civic-connect
```

Common issues:

- **502/503 on first request** — Oryx is still building; wait a few minutes.
- **Database connection refused** — confirm the PostgreSQL server has the
  `0.0.0.0` firewall rule (the script adds it) and that `DATABASE_URL` ends
  with `?sslmode=require`.
- **Frontend calls localhost** — the API URL is baked at build time. Redeploy
  after changing `NEXT_PUBLIC_API_URL`; a restart alone is not enough.
- **Images 404** — confirm `AZURE_STORAGE_CONNECTION_STRING` is set and the
  `media` container exists.

## Cost notes

- App Service B1 Linux plan: roughly $13/month (one plan, two apps).
- PostgreSQL B1ms + 32 GB: roughly $12–15/month after free-tier credit.
- Blob Storage + bandwidth: pennies for this workload.
- Delete the resource group when the project is graded to stop billing:

  ```powershell
  .\azure\teardown.ps1
  ```

## Security trade-offs in this setup

This is a course-project deployment, not a hardened production environment:

- The Blob container allows public read so complaint images render without SAS
  tokens. Do not store sensitive uploads there.
- PostgreSQL is reachable from Azure services (`0.0.0.0` firewall rule) rather
  than a private VNet. For production, use VNet integration + private DNS.
- Secrets live in App Service settings, which are encrypted at rest. For
  stronger isolation, move them to Key Vault and use managed identity.
- No custom domain or WAF. App Service provides HTTPS on
  `*.azurewebsites.net`.
