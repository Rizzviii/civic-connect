from django.contrib.auth import get_user_model
from rest_framework import status
from rest_framework.test import APITestCase

from .models import Donation

User = get_user_model()


class DonationPermissionsTests(APITestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin1', email='admin@example.com', password='StrongPassword123!', role='ADMIN'
        )
        self.donor = User.objects.create_user(
            username='donor1', email='donor@example.com', password='StrongPassword123!', role='DONOR'
        )
        self.citizen = User.objects.create_user(
            username='user1', email='user@example.com', password='StrongPassword123!', role='USER'
        )

    def test_donor_cannot_self_complete_or_submit_negative_amount(self):
        self.client.force_authenticate(user=self.donor)

        neg = self.client.post(
            '/api/donations/',
            {'project_name': 'School', 'type': 'Education', 'amount': '-100.00'},
        )
        self.assertEqual(neg.status_code, status.HTTP_400_BAD_REQUEST)

        res = self.client.post(
            '/api/donations/',
            {
                'project_name': 'School',
                'type': 'Education',
                'amount': '500.00',
                'status': 'COMPLETED',
            },
        )
        self.assertEqual(res.status_code, status.HTTP_201_CREATED)
        self.assertEqual(res.data['status'], 'PENDING')

        donation_id = res.data['id']
        patch_res = self.client.patch(f'/api/donations/{donation_id}/', {'status': 'COMPLETED'})
        self.assertEqual(patch_res.status_code, status.HTTP_403_FORBIDDEN)

        del_res = self.client.delete(f'/api/donations/{donation_id}/')
        self.assertEqual(del_res.status_code, status.HTTP_403_FORBIDDEN)

    def test_citizen_cannot_create_donation_and_admin_can_verify(self):
        self.client.force_authenticate(user=self.citizen)
        citizen_res = self.client.post(
            '/api/donations/',
            {'project_name': 'Clinic', 'type': 'Health', 'amount': '200.00'},
        )
        self.assertEqual(citizen_res.status_code, status.HTTP_403_FORBIDDEN)

        donation = Donation.objects.create(
            donor=self.donor, amount='250.00', project_name='Clinic', type='Health'
        )
        self.client.force_authenticate(user=self.admin)
        verify_res = self.client.patch(f'/api/donations/{donation.id}/', {'status': 'COMPLETED'})
        self.assertEqual(verify_res.status_code, status.HTTP_200_OK)
        self.assertEqual(verify_res.data['status'], 'COMPLETED')
