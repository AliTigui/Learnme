from django.contrib.auth import login, logout, update_session_auth_hash
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.utils.decorators import method_decorator
from rest_framework import status
from rest_framework import serializers
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.authentication import SessionAuthentication
from rest_framework_simplejwt.authentication import JWTAuthentication


@method_decorator(ensure_csrf_cookie, name="dispatch")
class AccountView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        user = request.user
        authenticated = user.is_authenticated
        details = getattr(user, "account_details", None) if authenticated else None
        return Response({
            "authenticated": authenticated,
            "is_staff": bool(authenticated and (user.is_staff or user.is_superuser)),
            "is_superuser": bool(authenticated and user.is_superuser),
            "is_customer": bool(authenticated and hasattr(user, "customer_profile")),
            "is_student": bool(authenticated and hasattr(user, "student_profile")),
            "is_minor": bool(details and details.is_minor),
            "guardian_phone": details.guardian_phone if details else "",
            "address_line": details.address_line if details else "",
            "city": details.city if details else "",
            "wilaya": details.wilaya if details else "",
            "postal_code": details.postal_code if details else "",
            "name": (user.get_full_name() or user.get_username()) if authenticated else "",
        })


class AccountRegisterView(APIView):
    """One account creation flow: client, student, or both."""
    permission_classes = [AllowAny]

    def post(self, request):
        from store.serializers import AccountRegistrationSerializer

        serializer = AccountRegistrationSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        user = serializer.save()
        account_type = serializer.validated_data.get("account_type", "BOTH")
        return Response({
            "user_id": user.id,
            "username": user.username,
            "account_type": account_type,
            "detail": "Account created.",
        }, status=status.HTTP_201_CREATED)


class AccountSessionView(APIView):
    """Let the existing JWT sign-in also work across Django staff pages."""
    authentication_classes = [JWTAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request):
        login(request._request, request.user, backend="django.contrib.auth.backends.ModelBackend")
        return Response({"authenticated": True})


class AccountLogoutView(APIView):
    authentication_classes = [SessionAuthentication]
    permission_classes = [AllowAny]

    def post(self, request):
        logout(request._request)
        return Response({"authenticated": False})


class PasswordChangeSerializer(serializers.Serializer):
    current_password = serializers.CharField(trim_whitespace=False, write_only=True)
    new_password = serializers.CharField(trim_whitespace=False, min_length=8, write_only=True)
    confirm_password = serializers.CharField(trim_whitespace=False, write_only=True)

    def validate(self, attrs):
        user = self.context["request"].user
        if not user.check_password(attrs["current_password"]):
            raise serializers.ValidationError({"current_password": "Current password is incorrect."})
        if attrs["new_password"] != attrs["confirm_password"]:
            raise serializers.ValidationError({"confirm_password": "Passwords do not match."})
        if attrs["new_password"] == attrs["current_password"]:
            raise serializers.ValidationError({"new_password": "Choose a different password."})
        try:
            validate_password(attrs["new_password"], user=user)
        except DjangoValidationError as error:
            raise serializers.ValidationError({"new_password": error.messages})
        return attrs


class AccountPasswordView(APIView):
    """Allow a signed-in user to change their own password."""
    authentication_classes = [SessionAuthentication, JWTAuthentication]
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = request.user
        serializer = PasswordChangeSerializer(data=request.data, context={"request": request})
        serializer.is_valid(raise_exception=True)
        user.set_password(serializer.validated_data["new_password"])
        user.save(update_fields=["password"])
        # Keep the current session alive after the password change.
        update_session_auth_hash(request._request, user)
        return Response({"detail": "Password updated."})
