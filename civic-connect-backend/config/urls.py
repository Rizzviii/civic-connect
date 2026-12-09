from django.contrib import admin
from django.urls import path, include
from django.conf import settings
from django.conf.urls.static import static

from config.views import health

urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/health/', health, name='health'),
    path('api/auth/', include('accounts.urls')),
    path('api/complaints/', include('complaints.urls')),
    path('api/donations/', include('donations.urls')),
    path('api/volunteers/', include('volunteers.urls')),
] + static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
