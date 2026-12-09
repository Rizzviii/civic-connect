import os

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = (
        'Create or promote the deployment administrator from '
        'DJANGO_SUPERUSER_USERNAME / EMAIL / PASSWORD.'
    )

    def handle(self, *args, **options):
        username = os.environ.get('DJANGO_SUPERUSER_USERNAME', '').strip()
        email = os.environ.get('DJANGO_SUPERUSER_EMAIL', '').strip()
        password = os.environ.get('DJANGO_SUPERUSER_PASSWORD', '')

        if not username or not password:
            self.stdout.write('ensure_admin: DJANGO_SUPERUSER_USERNAME/PASSWORD not set; skipping.')
            return

        User = get_user_model()
        user, created = User.objects.get_or_create(
            username=username,
            defaults={'email': email},
        )

        if email:
            user.email = email
        user.role = 'ADMIN'
        user.is_staff = True
        user.is_superuser = True
        user.is_active = True

        # Only set the password on first creation so a later password change
        # in the Django admin is not overwritten on every restart.
        if created:
            user.set_password(password)

        user.save()
        action = 'Created' if created else 'Updated'
        self.stdout.write(f'ensure_admin: {action} administrator "{username}".')
