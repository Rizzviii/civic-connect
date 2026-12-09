from unittest import mock

from django.contrib.auth import get_user_model
from django.core import mail
from django.test import override_settings
from django.urls import reverse
from django.utils import timezone
from datetime import timedelta
from rest_framework import status
from rest_framework.test import APITestCase

from .models import ContactMessage, EmailVerification

User = get_user_model()


class AccountsSecurityTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin1', email='admin@example.com', password='StrongPassword123!', role='ADMIN'
        )
        self.user = User.objects.create_user(
            username='citizen1', email='citizen@example.com', password='StrongPassword123!', role='USER'
        )

    def test_public_registration_blocks_admin_role(self):
        res = self.client.post(
            reverse('register'),
            {
                'username': 'hacker',
                'email': 'hacker@example.com',
                'password': 'StrongPassword123!',
                'role': 'ADMIN',
            },
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(User.objects.filter(username='hacker').exists())

    def test_public_registration_allows_volunteer_and_validates_password(self):
        weak = self.client.post(
            reverse('register'),
            {
                'username': 'vol1',
                'email': 'vol1@example.com',
                'password': '123',
                'role': 'VOLUNTEER',
            },
        )
        self.assertEqual(weak.status_code, status.HTTP_400_BAD_REQUEST)

        ok = self.client.post(
            reverse('register'),
            {
                'username': 'vol1',
                'email': 'vol1@example.com',
                'password': 'StrongPassword123!',
                'role': 'VOLUNTEER',
            },
        )
        self.assertEqual(ok.status_code, status.HTTP_201_CREATED)
        self.assertEqual(User.objects.get(username='vol1').role, 'VOLUNTEER')

    def test_profile_patch_cannot_escalate_role(self):
        self.client.force_authenticate(user=self.user)
        res = self.client.patch(
            reverse('profile'),
            {'role': 'ADMIN', 'phone_number': '1234567890'},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.role, 'USER')
        self.assertEqual(self.user.phone_number, '1234567890')

    def test_admin_cannot_delete_self(self):
        self.client.force_authenticate(user=self.admin)
        res = self.client.delete(reverse('user-delete', kwargs={'pk': self.admin.pk}))
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertTrue(User.objects.filter(pk=self.admin.pk).exists())

    def test_admin_can_create_user_and_list_contact_messages(self):
        contact_res = self.client.post(
            reverse('contact-messages'),
            {'name': 'Alice', 'email': 'alice@example.com', 'message': 'Hello!'},
        )
        self.assertEqual(contact_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(ContactMessage.objects.count(), 1)

        self.client.force_authenticate(user=self.user)
        self.assertEqual(self.client.get(reverse('contact-messages')).status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.admin)
        list_res = self.client.get(reverse('contact-messages'))
        self.assertEqual(list_res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(list_res.data), 1)


class EmailVerificationTests(APITestCase):
    password = 'StrongPassword123!'

    def register(self, username='newcitizen', email='newcitizen@example.com', role='USER'):
        return self.client.post(
            reverse('register'),
            {
                'username': username,
                'email': email,
                'password': self.password,
                'role': role,
            },
        )

    def test_registration_creates_unverified_user_and_emails_a_code(self):
        res = self.register()

        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertTrue(res.data['email_sent'])
        user = User.objects.get(username='newcitizen')
        self.assertFalse(user.is_email_verified)

        verification = EmailVerification.objects.get(user=user)
        self.assertEqual(len(verification.code), 6)
        self.assertTrue(verification.code.isdigit())

        self.assertEqual(len(mail.outbox), 1)
        self.assertIn(verification.code, mail.outbox[0].body)
        self.assertEqual(mail.outbox[0].to, ['newcitizen@example.com'])

    def test_registration_rejects_duplicate_email(self):
        self.register()
        res = self.client.post(
            reverse('register'),
            {
                'username': 'someoneelse',
                'email': 'NEWCITIZEN@example.com',
                'password': self.password,
                'role': 'USER',
            },
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertIn('email', res.data)
        self.assertEqual(User.objects.count(), 1)

    def test_verify_with_correct_code_marks_user_verified(self):
        self.register()
        user = User.objects.get(username='newcitizen')
        code = user.email_verification.code

        res = self.client.post(
            reverse('verify-email'), {'email': user.email, 'code': code}
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)

        user.refresh_from_db()
        self.assertTrue(user.is_email_verified)
        self.assertFalse(EmailVerification.objects.filter(user=user).exists())

        again = self.client.post(
            reverse('verify-email'), {'email': user.email, 'code': code}
        )
        self.assertEqual(again.status_code, status.HTTP_200_OK)
        self.assertTrue(again.data['already_verified'])

    def test_wrong_code_increments_attempts_then_locks_out(self):
        self.register()
        user = User.objects.get(username='newcitizen')
        correct = user.email_verification.code
        wrong = '000000' if correct != '000000' else '111111'

        for expected_remaining in (4, 3, 2, 1, 0):
            res = self.client.post(
                reverse('verify-email'), {'email': user.email, 'code': wrong}
            )
            self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
            self.assertEqual(res.data['attempts_remaining'], expected_remaining)

        locked = self.client.post(
            reverse('verify-email'), {'email': user.email, 'code': correct}
        )
        self.assertEqual(locked.status_code, status.HTTP_429_TOO_MANY_REQUESTS)
        self.assertEqual(locked.data['code'], 'too_many_attempts')

        user.refresh_from_db()
        self.assertFalse(user.is_email_verified)

    def test_expired_code_is_rejected(self):
        self.register()
        user = User.objects.get(username='newcitizen')
        code = user.email_verification.code

        EmailVerification.objects.filter(user=user).update(
            created_at=timezone.now() - timedelta(minutes=30)
        )

        res = self.client.post(
            reverse('verify-email'), {'email': user.email, 'code': code}
        )
        self.assertEqual(res.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertEqual(res.data['code'], 'code_expired')

    def test_resend_replaces_code_and_is_quiet_for_unknown_email(self):
        self.register()
        user = User.objects.get(username='newcitizen')

        res = self.client.post(
            reverse('resend-verification'), {'email': user.email}
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)
        self.assertEqual(len(mail.outbox), 2)

        verification = EmailVerification.objects.get(user=user)
        self.assertEqual(verification.attempts, 0)
        self.assertEqual(len(verification.code), 6)
        self.assertIn(verification.code, mail.outbox[1].body)

        unknown = self.client.post(
            reverse('resend-verification'), {'email': 'nobody@example.com'}
        )
        self.assertEqual(unknown.status_code, status.HTTP_200_OK)
        self.assertEqual(len(mail.outbox), 2)

    @override_settings(REQUIRE_EMAIL_VERIFICATION=True)
    def test_login_is_blocked_until_email_is_verified(self):
        self.register()
        user = User.objects.get(username='newcitizen')

        blocked = self.client.post(
            reverse('token_obtain_pair'),
            {'username': 'newcitizen', 'password': self.password},
        )
        self.assertEqual(blocked.status_code, status.HTTP_403_FORBIDDEN)
        self.assertEqual(blocked.data['code'], 'email_not_verified')

        code = user.email_verification.code
        self.client.post(
            reverse('verify-email'), {'email': user.email, 'code': code}
        )

        allowed = self.client.post(
            reverse('token_obtain_pair'),
            {'username': 'newcitizen', 'password': self.password},
        )
        self.assertEqual(allowed.status_code, status.HTTP_200_OK)
        self.assertIn('access', allowed.data)
        self.assertTrue(allowed.data['is_email_verified'])

    @override_settings(REQUIRE_EMAIL_VERIFICATION=True)
    def test_staff_are_exempt_from_verification(self):
        User.objects.create_user(
            username='staff1',
            email='staff1@example.com',
            password=self.password,
            role='ADMIN',
            is_staff=True,
        )
        res = self.client.post(
            reverse('token_obtain_pair'),
            {'username': 'staff1', 'password': self.password},
        )
        self.assertEqual(res.status_code, status.HTTP_200_OK)

    def test_verification_email_failure_does_not_break_registration(self):
        # No network: pretend the SMTP send blew up (SES sandbox, bad creds...).
        with mock.patch(
            'accounts.verification.send_mail', side_effect=OSError('smtp down')
        ):
            res = self.register(email='unreachable@example.com')

        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertFalse(res.data['email_sent'])
        self.assertTrue(User.objects.filter(username='newcitizen').exists())
