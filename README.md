# Civic Connect

A full-stack web platform that connects citizens with their community and local civic services. Civic Connect pairs a Django REST backend with a Next.js frontend, backed by PostgreSQL, and ships with Docker and cloud deployment configs (AWS and Azure).

> **Note:** Items marked with `TODO` should be filled in with project-specific details.

---

## Features

- TODO: Citizen registration and authentication
- TODO: Submit and track civic issues / requests
- TODO: Admin dashboard for managing reports
- TODO: Email notifications
- RESTful API consumed by a modern React-based frontend
- Containerized for consistent local and production environments

## Tech Stack

| Layer      | Technology                                  |
| ---------- | ------------------------------------------- |
| Frontend   | Next.js (React)                             |
| Backend    | Django, Gunicorn                            |
| Database   | PostgreSQL 16                               |
| DevOps     | Docker, Docker Compose                      |
| Cloud      | AWS, Azure deployment configs               |

## Project Structure

```
civic-connect/
├── civic-connect-backend/    # Django API
├── civic-connect-frontend/   # Next.js web app
├── aws/                      # AWS configuration
├── azure/                    # Azure configuration
├── deploy/aws/               # AWS deployment scripts
├── docker-compose.yml        # Local full-stack environment
├── run_civic_connect.bat     # Windows helper script to run the project
└── .gitignore
```

## Getting Started

### Prerequisites

- [Docker](https://www.docker.com/) and Docker Compose (recommended)
- Or, for manual setup: Python 3.10+, Node.js 18+, and PostgreSQL

### Option 1: Run with Docker (recommended)

From the repository root:

```bash
git clone https://github.com/Rizzviii/civic-connect.git
cd civic-connect
docker compose up --build
```

Once the containers are up:

| Service  | URL                          |
| -------- | ---------------------------- |
| Frontend | http://localhost:3000        |
| Backend  | http://localhost:8000        |
| API base | http://localhost:8000/api    |

The backend automatically runs database migrations on startup. Emails are printed to the console in local mode.

To stop the stack:

```bash
docker compose down
```

To also remove the database volume:

```bash
docker compose down -v
```

### Option 2: Run manually

**Backend**

```bash
cd civic-connect-backend
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

**Frontend**

```bash
cd civic-connect-frontend
npm install
npm run dev
```

### Option 3: Windows quick start

Run the included batch script from the repository root:

```bat
run_civic_connect.bat
```

## Configuration

The backend is configured through environment variables. The defaults used in `docker-compose.yml` for local development are:

| Variable                | Description                              | Local default                                   |
| ----------------------- | ---------------------------------------- | ----------------------------------------------- |
| `DJANGO_DEBUG`          | Enable Django debug mode                 | `true`                                          |
| `DJANGO_SECRET_KEY`     | Django secret key                        | `local-compose-dev-only`                        |
| `DJANGO_ALLOWED_HOSTS`  | Comma-separated allowed hosts            | `localhost,127.0.0.1,backend`                   |
| `CORS_ALLOWED_ORIGINS`  | Origins allowed to call the API          | `http://localhost:3000`                         |
| `CSRF_TRUSTED_ORIGINS`  | Trusted origins for CSRF                 | `http://localhost:3000`                         |
| `DATABASE_URL`          | PostgreSQL connection string             | `postgresql://civic:civic_local_password@db:5432/civic` |
| `DB_SSL_REQUIRE`        | Require SSL for DB connection            | `false`                                         |
| `EMAIL_BACKEND`         | Django email backend                     | `django.core.mail.backends.console.EmailBackend` |

The frontend uses:

| Variable              | Description               | Local default               |
| --------------------- | ------------------------- | --------------------------- |
| `NEXT_PUBLIC_API_URL` | Base URL of the backend API | `http://localhost:8000/api` |

> ⚠️ The values above are for **local development only**. Always use strong, unique secrets and disable debug mode in production.

## Deployment

Deployment resources are provided for cloud platforms:

- **AWS:** see the `aws/` and `deploy/aws/` directories
- **Azure:** see the `azure/` directory

TODO: Add step-by-step deployment instructions for your chosen platform.

## Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/your-feature`
3. Commit your changes: `git commit -m "Add your feature"`
4. Push to your branch: `git push origin feature/your-feature`
5. Open a Pull Request

## License

TODO: Add a license (e.g., MIT) and a `LICENSE` file.

## Acknowledgements

This repository is a fork of [hassan11072005/civic-connect](https://github.com/hassan11072005/civic-connect).
