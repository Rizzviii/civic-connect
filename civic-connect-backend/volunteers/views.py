from rest_framework import permissions, serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from .models import Activity


class IsAdminRole(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == 'ADMIN')


class ActivitySerializer(serializers.ModelSerializer):
    participants_count = serializers.SerializerMethodField()
    is_joined = serializers.SerializerMethodField()

    class Meta:
        model = Activity
        fields = ['id', 'title', 'description', 'date', 'location', 'participants_count', 'is_joined']

    def get_participants_count(self, obj):
        return obj.participants.count()

    def get_is_joined(self, obj):
        request = self.context.get('request')
        if request and request.user.is_authenticated:
            return obj.participants.filter(pk=request.user.pk).exists()
        return False


class ActivityViewSet(viewsets.ModelViewSet):
    queryset = Activity.objects.all().order_by('date')
    serializer_class = ActivitySerializer

    def get_permissions(self):
        if self.action in ['create', 'update', 'partial_update', 'destroy']:
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    @action(detail=True, methods=['post'])
    def join(self, request, pk=None):
        activity = self.get_object()
        activity.participants.add(request.user)
        serializer = self.get_serializer(activity)
        return Response(serializer.data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    def leave(self, request, pk=None):
        activity = self.get_object()
        activity.participants.remove(request.user)
        serializer = self.get_serializer(activity)
        return Response(serializer.data, status=status.HTTP_200_OK)
