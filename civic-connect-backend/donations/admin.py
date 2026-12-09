from django.contrib import admin

from .models import Donation


@admin.register(Donation)
class DonationAdmin(admin.ModelAdmin):
    list_display = ('project_name', 'donor', 'type', 'amount', 'status', 'date')
    list_filter = ('status', 'type')
    search_fields = ('project_name', 'donor__username')
