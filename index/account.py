from django.contrib.auth import login, logout
from django.utils.decorators import method_decorator
from rest_framework import status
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
        return Response({
            "authenticated": authenticated,
            "is_staff": bool(authenticated and (user.is_staff or user.is_superuser)),
            "is_superuser": bool(authenticated and user.is_superuser),
            "is_customer": bool(authenticated and hasattr(user, "customer_profile")),
            "is_student": bool(authenticated and hasattr(user, "student_profile")),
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
