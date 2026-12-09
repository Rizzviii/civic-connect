from django.contrib.auth import get_user_model
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase

from .models import Activity

User = get_user_model()


class VolunteerActivityTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin1', email='admin@example.com', password='StrongPassword123!', role='ADMIN'
        )
        self.volunteer = User.objects.create_user(
            username='vol1', email='vol1@example.com', password='StrongPassword123!', role='VOLUNTEER'
        )

    def test_admin_creates_activity_and_volunteer_can_join_and_leave(self):
        self.client.force_authenticate(user=self.volunteer)
        create_denied = self.client.post(
            '/api/volunteers/activities/',
            {'title': 'Park Cleanup', 'description': 'Clean central park', 'date': timezone.now().isoformat()},
        )
        self.assertEqual(create_denied.status_code, status.HTTP_403_FORBIDDEN)

        self.client.force_authenticate(user=self.admin)
        created = self.client.post(
            '/api/volunteers/activities/',
            {
                'title': 'Park Cleanup',
                'description': 'Clean central park',
                'date': timezone.now().isoformat(),
                'location': 'Central Park',
            },
        )
        self.assertEqual(created.status_code, status.HTTP_201_CREATED)
        activity_id = created.data['id']

        self.client.force_authenticate(user=self.volunteer)
        join_res = self.client.post(f'/api/volunteers/activities/{activity_id}/join/')
        self.assertEqual(join_res.status_code, status.HTTP_200_OK)
        self.assertTrue(join_res.data['is_joined'])
        self.assertEqual(join_res.data['participants_count'], 1)

        leave_res = self.client.post(f'/api/volunteers/activities/{activity_id}/leave/')
        self.assertEqual(leave_res.status_code, status.HTTP_200_OK)
        self.assertFalse(leave_res.data['is_joined'])
        self.assertEqual(leave_res.data['participants_count'], 0)
        self.assertEqual(Activity.objects.count(), 1)
