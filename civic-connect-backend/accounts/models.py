from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.db import models
from django.utils import timezone
from datetime import timedelta


class User(AbstractUser):
    class Role(models.TextChoices):
        ADMIN = 'ADMIN', 'Admin'
        USER = 'USER', 'User'
        DONOR = 'DONOR', 'Donor'
        VOLUNTEER = 'VOLUNTEER', 'Volunteer'

    role = models.CharField(max_length=50, choices=Role.choices, default=Role.USER)
    phone_number = models.CharField(max_length=15, blank=True, null=True)
    address = models.TextField(blank=True, null=True)
    is_email_verified = models.BooleanField(default=False)

    def __str__(self):
        return self.username


class EmailVerification(models.Model):
    """One active verification code per user.

    The code is short-lived and single-use. Attempts are counted so a six-digit
    code cannot be brute-forced before the code expires.
    """

    MAX_ATTEMPTS = 5

    user = models.OneToOneField(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='email_verification',
    )
    code = models.CharField(max_length=6)
    attempts = models.PositiveSmallIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    @property
    def expires_at(self):
        ttl = getattr(settings, 'EMAIL_VERIFICATION_TTL_MINUTES', 15)
        return self.created_at + timedelta(minutes=ttl)

    def is_expired(self):
        return timezone.now() >= self.expires_at

    def __str__(self):
        return f'Verification for {self.user}'



class ContactMessage(models.Model):
    name = models.CharField(max_length=150)
    email = models.EmailField()
    message = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"{self.name} ({self.email})"
