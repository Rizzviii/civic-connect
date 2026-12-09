import hmac

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.mail import send_mail
from rest_framework import generics, permissions, serializers, status
from rest_framework.exceptions import APIException
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.serializers import TokenObtainPairSerializer
from rest_framework_simplejwt.views import TokenObtainPairView

from .models import ContactMessage, EmailVerification
from .verification import (
    issue_code,
    send_verification_email,
    verification_required,
)

User = get_user_model()

PUBLIC_REGISTER_ROLES = {User.Role.USER, User.Role.DONOR, User.Role.VOLUNTEER}


# --- Permissions ---

class IsAdminRole(permissions.BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and request.user.is_authenticated and request.user.role == 'ADMIN')


class EmailNotVerified(APIException):
    """Raised at login when verification is enforced and the user is pending."""

    status_code = status.HTTP_403_FORBIDDEN
    default_detail = 'This account has not verified its email address.'
    default_code = 'email_not_verified'


# --- Serializers ---

class UserSerializer(serializers.ModelSerializer):
    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'role', 'phone_number', 'address',
            'is_email_verified', 'date_joined',
        ]
        read_only_fields = ['id', 'role', 'is_email_verified', 'date_joined']


class RegisterSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True)
    email = serializers.EmailField(required=True, allow_blank=False)

    class Meta:
        model = User
        fields = ['username', 'email', 'password', 'role', 'phone_number', 'address']

    def validate_role(self, value):
        if value not in PUBLIC_REGISTER_ROLES:
            raise serializers.ValidationError("Public registration is only allowed for User, Donor, or Volunteer roles.")
        return value

    def validate_email(self, value):
        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError('An account with this email already exists.')
        return value

    def validate_password(self, value):
        validate_password(value)
        return value

    def create(self, validated_data):
        return User.objects.create_user(
            username=validated_data['username'],
            email=validated_data['email'],
            password=validated_data['password'],
            role=validated_data.get('role', User.Role.USER),
            phone_number=validated_data.get('phone_number', ''),
            address=validated_data.get('address', ''),
        )


class AdminUserCreateSerializer(serializers.ModelSerializer):
    password = serializers.CharField(write_only=True, required=False, allow_blank=False)
    email = serializers.EmailField(required=True, allow_blank=False)

    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'password', 'role', 'phone_number', 'address', 'date_joined']
        read_only_fields = ['id', 'date_joined']

    def validate_password(self, value):
        validate_password(value)
        return value

    def create(self, validated_data):
        password = validated_data.pop('password', None) or 'password123'
        return User.objects.create_user(
            username=validated_data['username'],
            email=validated_data['email'],
            password=password,
            role=validated_data.get('role', User.Role.USER),
            phone_number=validated_data.get('phone_number', ''),
            address=validated_data.get('address', ''),
        )


class ContactMessageSerializer(serializers.ModelSerializer):
    class Meta:
        model = ContactMessage
        fields = ['id', 'name', 'email', 'message', 'created_at']
        read_only_fields = ['id', 'created_at']


# --- Custom Token Serializer to include Role ---

class CustomTokenObtainPairSerializer(TokenObtainPairSerializer):
    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        token['role'] = user.role
        token['username'] = user.username
        return token

    def validate(self, attrs):
        data = super().validate(attrs)
        user = self.user
        if (
            verification_required()
            and not user.is_email_verified
            and not user.is_staff
            and not user.is_superuser
        ):
            raise EmailNotVerified(
                {
                    'detail': (
                        'This account has not verified its email address. '
                        'Check your inbox for the six-digit code.'
                    ),
                    'code': 'email_not_verified',
                    'email': user.email,
                }
            )
        data['role'] = user.role
        data['username'] = user.username
        data['email'] = user.email
        data['is_email_verified'] = user.is_email_verified
        return data


# --- Views ---

class RegisterView(generics.CreateAPIView):
    queryset = User.objects.all()
    permission_classes = (permissions.AllowAny,)
    serializer_class = RegisterSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()

        verification = issue_code(user)
        email_sent = send_verification_email(user, verification.code)

        return Response(
            {
                'detail': (
                    f'Account created. Enter the six-digit code sent to {user.email}.'
                ),
                'id': user.id,
                'username': user.username,
                'email': user.email,
                'role': user.role,
                'verification_required': verification_required(),
                'email_sent': email_sent,
            },
            status=status.HTTP_201_CREATED,
        )


class VerifyEmailView(APIView):
    permission_classes = (permissions.AllowAny,)

    def post(self, request):
        email = str(request.data.get('email', '')).strip()
        code = str(request.data.get('code', '')).strip()

        if not email or not code:
            return Response(
                {'detail': 'Email and code are required.', 'code': 'missing_fields'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        user = User.objects.filter(email__iexact=email).order_by('id').first()
        if user is None:
            return Response(
                {'detail': 'Invalid email or code.', 'code': 'invalid_code'},
                status=status.HTTP_400_BAD_REQUEST,
            )

        if user.is_email_verified:
            return Response(
                {'detail': 'This email address is already verified.', 'already_verified': True},
                status=status.HTTP_200_OK,
            )

        verification = EmailVerification.objects.filter(user=user).first()
        if verification is None:
            return Response(
                {
                    'detail': 'No verification code is pending. Request a new one.',
                    'code': 'no_pending_code',
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if verification.is_expired():
            verification.delete()
            return Response(
                {
                    'detail': 'That code has expired. Request a new one.',
                    'code': 'code_expired',
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        if verification.attempts >= EmailVerification.MAX_ATTEMPTS:
            return Response(
                {
                    'detail': 'Too many incorrect attempts. Request a new code.',
                    'code': 'too_many_attempts',
                },
                status=status.HTTP_429_TOO_MANY_REQUESTS,
            )

        if not hmac.compare_digest(verification.code, code):
            verification.attempts += 1
            verification.save(update_fields=['attempts'])
            remaining = EmailVerification.MAX_ATTEMPTS - verification.attempts
            return Response(
                {
                    'detail': 'Invalid email or code.',
                    'code': 'invalid_code',
                    'attempts_remaining': max(remaining, 0),
                },
                status=status.HTTP_400_BAD_REQUEST,
            )

        verification.delete()
        user.is_email_verified = True
        user.save(update_fields=['is_email_verified'])

        return Response(
            {'detail': 'Email verified. You can now log in.', 'is_email_verified': True},
            status=status.HTTP_200_OK,
        )


class ResendVerificationView(APIView):
    permission_classes = (permissions.AllowAny,)

    def post(self, request):
        email = str(request.data.get('email', '')).strip()

        # Always answer the same way so this endpoint cannot be used to probe
        # which email addresses have accounts.
        response = Response(
            {
                'detail': (
                    'If that address has an unverified account, a new code is on its way.'
                )
            },
            status=status.HTTP_200_OK,
        )

        if not email:
            return response

        user = User.objects.filter(email__iexact=email).order_by('id').first()
        if user is None or user.is_email_verified:
            return response

        verification = issue_code(user)
        send_verification_email(user, verification.code)
        return response


class CustomTokenObtainPairView(TokenObtainPairView):
    serializer_class = CustomTokenObtainPairSerializer


class UserProfileView(generics.RetrieveUpdateAPIView):
    queryset = User.objects.all()
    permission_classes = (permissions.IsAuthenticated,)
    serializer_class = UserSerializer

    def get_object(self):
        return self.request.user


class UserListCreateView(generics.ListCreateAPIView):
    queryset = User.objects.all().order_by('-date_joined')
    permission_classes = [IsAdminRole]

    def get_serializer_class(self):
        if self.request.method == 'POST':
            return AdminUserCreateSerializer
        return UserSerializer


class UserDeleteView(generics.DestroyAPIView):
    queryset = User.objects.all()
    permission_classes = [IsAdminRole]

    def destroy(self, request, *args, **kwargs):
        instance = self.get_object()
        if instance == request.user:
            return Response(
                {'error': 'You cannot delete your own administrator account.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        return super().destroy(request, *args, **kwargs)


class ContactMessageListCreateView(generics.ListCreateAPIView):
    queryset = ContactMessage.objects.all().order_by('-created_at')
    serializer_class = ContactMessageSerializer

    def get_permissions(self):
        if self.request.method == 'POST':
            return [permissions.AllowAny()]
        return [IsAdminRole()]

    def perform_create(self, serializer):
        contact = serializer.save()
        send_mail(
            subject=f"[CivicConnect Contact] Message from {contact.name}",
            message=f"From: {contact.name} <{contact.email}>\n\n{contact.message}",
            from_email=getattr(settings, 'DEFAULT_FROM_EMAIL', 'noreply@civicconnect.local'),
            recipient_list=[getattr(settings, 'CONTACT_EMAIL', getattr(settings, 'DEFAULT_FROM_EMAIL', 'support@civicconnect.com'))],
            fail_silently=True,
        )
