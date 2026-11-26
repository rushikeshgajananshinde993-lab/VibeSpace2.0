"""Minimal Django app config for VibeSpace."""
from django.apps import AppConfig


class CoreConfig(AppConfig):
    name = "core"

    def ready(self):
        import database
        database.init_db()
