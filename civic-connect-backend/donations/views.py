from rest_framework import permissions, serializers, viewsets

from .models import Donation


class IsAdminRole(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == 'ADMIN')


class IsDonorOrAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and getattr(request.user, 'role', '') in ('DONOR', 'ADMIN')
        )


class DonationSerializer(serializers.ModelSerializer):
    donor_username = serializers.ReadOnlyField(source='donor.username')

    class Meta:
        model = Donation
        fields = ['id', 'donor', 'donor_username', 'amount', 'project_name', 'type', 'status', 'date']
        read_only_fields = ['donor', 'date', 'status']

    def validate_amount(self, value):
        if value <= 0:
            raise serializers.ValidationError('Donation amount must be greater than zero.')
        return value


class AdminDonationSerializer(DonationSerializer):
    class Meta(DonationSerializer.Meta):
        read_only_fields = ['donor', 'date']


class DonationViewSet(viewsets.ModelViewSet):
    serializer_class = DonationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_serializer_class(self):
        if self.request.user.is_authenticated and getattr(self.request.user, 'role', '') == 'ADMIN':
            return AdminDonationSerializer
        return DonationSerializer

    def get_permissions(self):
        if self.action in ['update', 'partial_update', 'destroy']:
            return [IsAdminRole()]
        if self.action == 'create':
            return [IsDonorOrAdmin()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'ADMIN':
            return Donation.objects.all().order_by('-date')
        if user.role == 'DONOR':
            return Donation.objects.filter(donor=user).order_by('-date')
        return Donation.objects.none()

    def perform_create(self, serializer):
        serializer.save(donor=self.request.user)
