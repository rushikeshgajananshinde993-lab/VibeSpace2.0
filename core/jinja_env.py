"""Jinja2 helpers so the original VibeSpace templates render under Django."""
import jinja2
from django.conf import settings
from django.urls import reverse
from django.templatetags.static import static

import config


class VibeEnvironment(jinja2.Environment):
    """Jinja2 environment that exposes Flask-compatible helpers globally."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.globals["url_for"] = url_for
        self.globals["static_url"] = static_url


def url_for(endpoint, **kwargs):
    """Flask-compatible url_for() shim used by every existing template."""
    from urllib.parse import urlencode
    if endpoint == "static":
        return static(kwargs.get("filename", ""))
    try:
        return reverse(endpoint, kwargs=kwargs)
    except Exception:
        pass
    # Some links pass query-string arguments (e.g. ?next=...). Drop them one at
    # a time until Django can reverse the remaining URL pattern.
    keys = list(kwargs)
    for key in keys:
        subset = {k: v for k, v in kwargs.items() if k != key}
        try:
            url = reverse(endpoint, kwargs=subset)
        except Exception:
            continue
        return url + "?" + urlencode({key: kwargs[key]})
    try:
        return reverse(endpoint)
    except Exception:
        return "/" + endpoint


def static_url(filename):
    return static(filename)


class RequestShim:
    """Exposes the Flask request attributes used by the shared templates."""

    def __init__(self, request):
        self._request = request
        self.args = request.GET
        self.form = request.POST
        self.GET = request.GET
        self.POST = request.POST
        self.path = request.path
        self.method = request.method
        self.host_url = request.build_absolute_uri("/")


def globals(request):
    """Values the templates expect to receive on every page."""
    uid = request.session.get("user_id")
    user = None
    if uid:
        try:
            import database
            user = database.get_user_by_id(uid)
        except Exception:
            user = None
    return {
        "app_name": config.APP_NAME,
        "app_tagline": config.APP_TAGLINE,
        "app_version": config.APP_VERSION,
        "user": user,
        "session": request.session,
        "request": RequestShim(request),
    }
