from django.contrib.auth import get_user_model
from django.core import mail
from rest_framework import status
from rest_framework.test import APITestCase

from .models import Complaint

User = get_user_model()


class ComplaintPermissionsTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin1', email='admin@example.com', password='StrongPassword123!', role='ADMIN'
        )
        self.citizen = User.objects.create_user(
            username='user1', email='user1@example.com', password='StrongPassword123!', role='USER'
        )
        self.donor = User.objects.create_user(
            username='donor1', email='donor1@example.com', password='StrongPassword123!', role='DONOR'
        )

    def test_user_cannot_set_complaint_status_on_create_or_update(self):
        self.client.force_authenticate(user=self.citizen)
        create_res = self.client.post(
            '/api/complaints/',
            {
                'title': 'Broken streetlight',
                'description': 'Dark corner on 5th Ave',
                'category': 'Infrastructure',
                'status': 'RESOLVED',
            },
        )
        self.assertEqual(create_res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(create_res.data['status'], 'PENDING')

        complaint_id = create_res.data['id']
        patch_res = self.client.patch(
            f'/api/complaints/{complaint_id}/',
            {'status': 'RESOLVED'},
        )
        self.assertEqual(patch_res.status_code, status.HTTP_200_OK)
        self.assertEqual(Complaint.objects.get(pk=complaint_id).status, 'PENDING')

    def test_user_cannot_edit_non_pending_complaint(self):
        complaint = Complaint.objects.create(
            title='Pothole',
            description='Big pothole',
            category='Infrastructure',
            status='IN_PROGRESS',
            created_by=self.citizen,
        )
        self.client.force_authenticate(user=self.citizen)
        res = self.client.patch(f'/api/complaints/{complaint.id}/', {'title': 'Updated'})
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

        del_res = self.client.delete(f'/api/complaints/{complaint.id}/')
        self.assertEqual(del_res.status_code, status.HTTP_403_FORBIDDEN)

    def test_donor_cannot_create_complaint(self):
        self.client.force_authenticate(user=self.donor)
        res = self.client.post(
            '/api/complaints/',
            {'title': 'Test', 'description': 'Desc', 'category': 'Other'},
        )
        self.assertEqual(res.status_code, status.HTTP_403_FORBIDDEN)

    def test_admin_can_update_status_and_admin_delete_sends_email(self):
        complaint = Complaint.objects.create(
            title='Spam report',
            description='Invalid content',
            category='Other',
            created_by=self.citizen,
        )
        self.client.force_authenticate(user=self.admin)
        status_res = self.client.patch(f'/api/complaints/{complaint.id}/', {'status': 'REJECTED'})
        self.assertEqual(status_res.status_code, status.HTTP_200_OK)
        self.assertEqual(status_res.data['status'], 'REJECTED')

        del_res = self.client.post(
            f'/api/complaints/{complaint.id}/admin_delete/',
            {'reason': 'Spam submission'},
        )
        self.assertEqual(del_res.status_code, status.HTTP_200_OK)
        self.assertFalse(Complaint.objects.filter(pk=complaint.id).exists())
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn('Spam submission', mail.outbox[0].body)
