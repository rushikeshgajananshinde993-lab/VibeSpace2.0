"""Django settings for VibeSpace."""
import os
import config as _config

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = BASE_DIR

# SECURITY SETTINGS
SECRET_KEY = os.environ.get("SECRET_KEY") or _config.secret_key()

DEBUG = os.environ.get("DEBUG", "True").lower() == "true"

ALLOWED_HOSTS = ["localhost", "127.0.0.1"]

RENDER_HOSTNAME = os.environ.get("RENDER_EXTERNAL_HOSTNAME")

CSRF_TRUSTED_ORIGINS = []

if RENDER_HOSTNAME:
    ALLOWED_HOSTS.append(RENDER_HOSTNAME)
    CSRF_TRUSTED_ORIGINS.append(f"https://{RENDER_HOSTNAME}")

SESSION_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_SECURE = not DEBUG

SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")

# DATABASE DIRECTORY
os.makedirs(os.path.join(BASE_DIR, "database"), exist_ok=True)

# APPLICATIONS
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "core",
]

# MIDDLEWARE
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
]

ROOT_URLCONF = "vsdjango.urls"
LOGIN_URL = "/login"

# TEMPLATES
TEMPLATES = [
    {
        "BACKEND": "django.template.backends.jinja2.Jinja2",
        "DIRS": [os.path.join(SOURCE, "templates")],
        "APP_DIRS": False,
        "OPTIONS": {
            "environment": "core.jinja_env.VibeEnvironment",
            "context_processors": [
                "core.jinja_env.globals",
            ],
        },
    },
]

WSGI_APPLICATION = "vsdjango.wsgi.application"

# DATABASE
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": os.path.join(BASE_DIR, "database", "django.db"),
    }
}

# PASSWORD VALIDATORS
AUTH_PASSWORD_VALIDATORS = []

# INTERNATIONALIZATION
LANGUAGE_CODE = "en-us"
TIME_ZONE = "Asia/Kolkata"
USE_I18N = True
USE_TZ = False

# STATIC FILES
STATIC_URL = "/static/"

STATICFILES_DIRS = [
    os.path.join(BASE_DIR, "static_override"),
    os.path.join(BASE_DIR, "static"),
]

STATIC_ROOT = os.path.join(BASE_DIR, "staticfiles")

# DEFAULT SETTINGS
DEFAULT_AUTO_FIELD = "django.db.models.AutoField"

SESSION_COOKIE_AGE = 60 * 60 * 24 * 30

# Persistent Login Settings
SESSION_COOKIE_AGE = 2592000
SESSION_EXPIRE_AT_BROWSER_CLOSE = False
SESSION_SAVE_EVERY_REQUEST = True
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = os.environ.get("RENDER") == "true"


# VibeSpace Production Security

IS_RENDER = (
    os.environ.get("RENDER", "").lower() == "true"
    or bool(os.environ.get("RENDER_EXTERNAL_HOSTNAME"))
)

DEBUG = not IS_RENDER

if IS_RENDER:
    ALLOWED_HOSTS = [
        os.environ.get("RENDER_EXTERNAL_HOSTNAME", "")
    ]
    ALLOWED_HOSTS += [
        h.strip()
        for h in os.environ.get("EXTRA_ALLOWED_HOSTS", "").split(",")
        if h.strip()
    ]
    ALLOWED_HOSTS = [h for h in ALLOWED_HOSTS if h]

    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_HSTS_SECONDS = 300
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True

SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "same-origin"

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"

X_FRAME_OPTIONS = "DENY"

if "django.middleware.clickjacking.XFrameOptionsMiddleware" not in MIDDLEWARE:
    MIDDLEWARE.append(
        "django.middleware.clickjacking.XFrameOptionsMiddleware"
    )


# VibeSpace targeted upgrade v1
# Auth cookies are not accessible to browser scripts. HTTPS only on Render.
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
SESSION_COOKIE_SECURE = (os.environ.get("RENDER", "").lower() == "true" or bool(os.environ.get("RENDER_EXTERNAL_HOSTNAME")))
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
SESSION_COOKIE_AGE = 2592000
SESSION_EXPIRE_AT_BROWSER_CLOSE = False
SECRET_KEY = os.environ.get("DJANGO_SECRET_KEY") or SECRET_KEY
