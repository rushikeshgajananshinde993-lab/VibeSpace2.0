"""URL map - Flask endpoint names are preserved for the shared Jinja2 templates."""
from django.urls import path, re_path
from django.contrib.staticfiles.views import serve as static_serve

from core import views, vibe_requested

urlpatterns = [
    path("", views.home, name="home"),
    path("", views.home, name="index"),
    path("health", views.health, name="health"),

    path("register", views.register, name="register"),
    path("login", views.login, name="login"),
    path("logout", views.logout, name="logout"),

    path("dashboard", views.dashboard, name="dashboard"),
    path("room/create", views.room_create, name="room_create"),
    path("join", views.join, name="join"),
    path("join", views.join, name="join_room_page"),
    path("join/<str:room_code>", views.join, name="join_room"),
    path("room/<str:room_code>", views.editor, name="editor"),
    path("work/<int:room_id>/history", views.work_history, name="work_history"),
    path("s/<str:token>", views.share_landing, name="share_landing"),
    path("review/<int:room_id>", views.review, name="review"),
    path("admin", views.admin, name="admin"),

    path("api/languages", views.api_languages, name="api_languages"),
    path("api/members/<str:room_code>", views.api_members, name="api_room_members"),
    path("api/versions/<str:room_code>", views.api_versions, name="api_versions"),
    path("api/messages/<str:room_code>", views.api_messages, name="api_messages"),
    path("api/activity/<str:room_code>", views.api_activity, name="api_activity"),
    path("api/version/save", views.api_version_save, name="api_version_save"),
    path("api/version/restore", views.api_version_restore, name="api_version_restore"),
    path("api/file/create", views.api_file_create, name="api_file_create"),
    path("api/file/save", views.api_file_save, name="api_file_save"),
    path("api/file/rename", views.api_file_rename, name="api_file_rename"),
    path("api/file/delete", views.api_file_delete, name="api_file_delete"),
    path("api/run", views.api_run, name="api_run"),
    path("api/template", views.api_template, name="api_template"),
    path("api/analyze", views.api_analyze, name="api_analyze"),
    path("api/note", views.api_note, name="api_note"),
    path("api/shares/<str:room_code>", views.api_shares, name="api_shares"),
    path("api/share/revoke/<int:share_id>", views.api_revoke, name="api_revoke"),
    path("api/status", views.api_status, name="api_status"),
    path("api/features/search", views.api_search, name="api_search"),
    path("api/room/<str:room_code>/export", views.api_export, name="api_export"),
    path("api/room/<str:room_code>/stats", views.api_stats, name="api_stats"),
    path("api/snippets", views.api_snippets, name="api_snippets"),
    path("api/feature-status", views.api_feature_status, name="api_feature_status"),
    path("api/form/submit", views.api_form_submit, name="api_form_submit"),
    path("api/submissions/<str:room_code>", views.api_submissions, name="api_submissions"),

    # Compatibility aliases: the browser scripts use these URL shapes.
    # They point at the exact same views as the canonical API routes above.
    path("api/room/<str:room_code>/messages", views.api_messages, name="api_room_messages"),
    path("api/room/<str:room_code>/versions", views.api_versions, name="api_room_versions"),
    path("api/room/<str:room_code>/shares", views.api_shares, name="api_room_shares"),
    path("api/share/<int:share_id>/revoke", views.api_revoke, name="api_revoke_alias"),
    path("api/features/search", views.api_search, name="api_search_alias"),
    path("api/files/create", views.api_file_create, name="api_file_create_alias"),
    path("api/files/rename", views.api_file_rename, name="api_file_rename_alias"),
    path("api/files/delete", views.api_file_delete, name="api_file_delete_alias"),
    path("api/files/save", views.api_file_save, name="api_file_save_alias"),

    path("api/files/<str:room_code>", views.api_files, name="api_room_files"),

    path("api/chat/delete", vibe_requested.chat_delete, name="chat_delete"),
    path("api/import/file", vibe_requested.file_import, name="file_import"),
    path("rt/poll", views.rt_poll, name="rt_poll"),
    path("rt/emit", views.rt_emit, name="rt_emit"),

    re_path(r"^static/(?P<path>.*)$", static_serve),
]
