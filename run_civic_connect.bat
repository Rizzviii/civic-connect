@echo off
echo ==========================================
echo    Starting CivicConnect System
echo ==========================================

echo.
echo [1/2] Starting Django Backend (Port 8000)...
start "Django Backend" cmd /k "cd civic-connect-backend && set "DJANGO_DEBUG=true" && python manage.py runserver 0.0.0.0:8000"

echo.
echo [2/2] Starting Next.js Frontend (Port 3000)...
start "Next.js Frontend" cmd /k "cd civic-connect-frontend && npm run dev"

echo.
echo ==========================================
echo    System Started!
echo    - Frontend: http://localhost:3000
echo    - Backend:  http://localhost:8000
echo ==========================================
echo.
pause
