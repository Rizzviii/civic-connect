from django.conf import settings
from django.core.mail import send_mail
from rest_framework import parsers, permissions, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from .models import Complaint


class ComplaintSerializer(serializers.ModelSerializer):
    created_username = serializers.ReadOnlyField(source='created_by.username')

    class Meta:
        model = Complaint
        fields = [
            'id', 'title', 'description', 'category', 'status',
            'created_by', 'created_username', 'created_at', 'location', 'image',
        ]
        read_only_fields = ['created_by', 'created_at', 'status']


class AdminComplaintSerializer(ComplaintSerializer):
    class Meta(ComplaintSerializer.Meta):
        read_only_fields = ['created_by', 'created_at']


class IsOwnerPendingOrAdmin(permissions.BasePermission):
    def has_object_permission(self, request, view, obj):
        if request.method in permissions.SAFE_METHODS:
            return True
        if request.user.is_authenticated and getattr(request.user, 'role', '') == 'ADMIN':
            return True
        return obj.created_by == request.user and obj.status == 'PENDING'


class IsUserOrAdmin(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and getattr(request.user, 'role', '') in ('USER', 'ADMIN')
        )


class IsAdminRole(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == 'ADMIN')


class ComplaintViewSet(viewsets.ModelViewSet):
    serializer_class = ComplaintSerializer
    permission_classes = [permissions.IsAuthenticated]
    parser_classes = (parsers.MultiPartParser, parsers.FormParser, parsers.JSONParser)

    def get_serializer_class(self):
        if self.request.user.is_authenticated and getattr(self.request.user, 'role', '') == 'ADMIN':
            return AdminComplaintSerializer
        return ComplaintSerializer

    def get_permissions(self):
        if self.action == 'admin_delete':
            return [IsAdminRole()]
        if self.action == 'create':
            return [IsUserOrAdmin()]
        if self.action in ['update', 'partial_update', 'destroy']:
            return [permissions.IsAuthenticated(), IsOwnerPendingOrAdmin()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        user = self.request.user
        if user.role == 'ADMIN':
            return Complaint.objects.all().order_by('-created_at')
        if user.role == 'USER':
            return Complaint.objects.filter(created_by=user).order_by('-created_at')
        return Complaint.objects.none()

    def perform_create(self, serializer):
        serializer.save(created_by=self.request.user)

    @action(detail=True, methods=['post'])
    def admin_delete(self, request, pk=None):
        complaint = self.get_object()
        reason = (request.data.get('reason') or '').strip()

        if not reason:
            return Response({'error': 'Reason is required'}, status=status.HTTP_400_BAD_REQUEST)

        recipient_email = complaint.created_by.email
        complaint_title = complaint.title
        complaint.delete()

        if recipient_email:
            send_mail(
                subject=f'Complaint Removed: {complaint_title}',
                message=(
                    f'Your complaint "{complaint_title}" was removed by an administrator.\n\n'
                    f'Reason: {reason}'
                ),
                from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@civicconnect.local'),
                recipient_list=[recipient_email],
                fail_silently=True,
            )

        return Response({'message': 'Complaint deleted successfully'}, status=status.HTTP_200_OK)
