from django.db import connection
from django.http import JsonResponse


def health(request):
    """Lightweight liveness/readiness endpoint for Azure App Service."""
    try:
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1')
            cursor.fetchone()
    except Exception:
        return JsonResponse({'status': 'error', 'database': 'unavailable'}, status=503)

    return JsonResponse({'status': 'ok', 'database': 'ok'})
