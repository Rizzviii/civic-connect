"""Helpers for the email verification flow.

The flow is intentionally small:

1. Registration creates the user and a six-digit code.
2. The code is emailed (console backend locally, SES in AWS).
3. ``POST /api/auth/verify-email/`` marks the user verified.
4. ``POST /api/auth/resend-verification/`` issues a fresh code.

Nothing here ever logs or returns a stored code outside of the outgoing email.
"""
import logging
import secrets

from django.conf import settings
from django.core.mail import send_mail

from .models import EmailVerification

logger = logging.getLogger(__name__)


def generate_code() -> str:
    return f'{secrets.randbelow(1_000_000):06d}'


def issue_code(user) -> EmailVerification:
    """Create or replace the user's verification code."""
    return EmailVerification.objects.update_or_create(
        user=user,
        defaults={'code': generate_code(), 'attempts': 0},
    )[0]


def send_verification_email(user, code: str) -> bool:
    """Email the code. Returns False instead of raising if delivery fails.

    A failed send must not turn a successful registration into a 500. In AWS
    the usual cause is SES sandbox mode with an unverified recipient; the
    problem shows up in the logs and the user can request a resend.
    """
    minutes = getattr(settings, 'EMAIL_VERIFICATION_TTL_MINUTES', 15)
    subject = 'Verify your CivicConnect email'
    message = (
        f'Hi {user.username},\n\n'
        f'Your CivicConnect verification code is: {code}\n\n'
        f'It expires in {minutes} minutes and can only be used once.\n'
        'If you did not create this account, you can ignore this email.\n'
    )
    try:
        send_mail(
            subject,
            message,
            getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@civicconnect.local'),
            [user.email],
            fail_silently=False,
        )
        return True
    except Exception:  # noqa: BLE001 - delivery failures must not break signup
        logger.exception('Could not send verification email to %s', user.email)
        return False


def verification_required() -> bool:
    return bool(getattr(settings, 'REQUIRE_EMAIL_VERIFICATION', False))
