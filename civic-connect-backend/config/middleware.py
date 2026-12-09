from django.http import HttpResponse


class HealthCheckMiddleware:
    """Answer the load balancer's health check before host validation.

    ECS/ALB health checks may send the container IP in the Host header, which
    would otherwise make Django return ``400 DisallowedHost`` and cause the
    task to be restarted. This middleware runs first in ``MIDDLEWARE`` and
    handles ``/health/`` without touching the database.
    """

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.path == '/health/':
            return HttpResponse('ok', content_type='text/plain')
        return self.get_response(request)
