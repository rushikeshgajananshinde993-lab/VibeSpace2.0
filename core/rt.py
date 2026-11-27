"""Polling-based real-time hub - a Socket.IO-compatible API without extra dependencies.

The browser still speaks the old Socket.IO event names.  Instead of a WebSocket
server, Django exposes two small HTTP endpoints:

    POST /rt/emit   -> rt.handle() appends an event to the room stream
    GET  /rt/poll   -> rt.poll()   returns every event newer than a cursor

static/js/vibe-socket.js turns those endpoints into the `window.io()` object the
original templates expect, so no browser code had to be rewritten.
"""
import threading
import time

import database

_lock = threading.RLock()
_streams = {}          # room code -> [event, event, ...]
_presence = {}         # room code -> {sid: user info}
_seq = 0
_sid = 0
PRESENCE_TTL = 20      # seconds before an inactive tab disappears from the list


def _next_sid():
    global _sid
    with _lock:
        _sid += 1
        return "django-%d" % _sid


def new_session():
    return _next_sid()


def emit_event(code, event, data, sender_sid=None):
    """Append an event to a room's stream so every connected client receives it.

    When sender_sid is given, it is attached to the payload.  The browser shim
    ignores events carrying its own sid, which is the equivalent of Socket.IO's
    skip_sid / `to(room, include_self=False)` behaviour.
    """
    global _seq
    code = str(code or "").upper()
    payload = dict(data or {})
    if sender_sid:
        payload["sid"] = sender_sid
    with _lock:
        _seq += 1
        _streams.setdefault(code, []).append({"id": _seq, "event": event, "data": payload})
        if len(_streams[code]) > 600:
            _streams[code] = _streams[code][-300:]
        return _seq


def _public_members(code):
    now = time.time()
    users = _presence.get(code, {})
    result = []
    for info in users.values():
        item = {k: v for k, v in info.items() if not k.startswith("_")}
        result.append(item)
    return result


def touch_presence(code, sid, info=None):
    """Refresh a visitor's presence and broadcast the list when it changes."""
    code = str(code or "").upper()
    with _lock:
        users = _presence.setdefault(code, {})
        now = time.time()
        before = set(users)
        for key, value in list(users.items()):
            if now - value.get("_seen", 0) > PRESENCE_TTL:
                del users[key]
        if sid:
            entry = dict(info or {})
            entry["sid"] = sid
            entry["_seen"] = now
            users[sid] = entry
        after = set(users)
        if before != after:
            emit_event(code, "members_update", {"members": _public_members(code)})
        return _public_members(code)


def drop_presence(code, sid):
    code = str(code or "").upper()
    with _lock:
        users = _presence.get(code, {})
        if sid in users:
            del users[sid]
            emit_event(code, "members_update", {"members": _public_members(code)})


def poll(code, since=0, sid=None, info=None):
    """Return events newer than `since`, refreshing this visitor's presence."""
    code = str(code or "").upper()
    with _lock:
        if sid:
            touch_presence(code, sid, info)
        events = [e for e in _streams.get(code, []) if e["id"] > since]
        cursor = max([e["id"] for e in _streams.get(code, [])] or [0])
        if since < 0 or since > cursor:
            return [], cursor
        batch = events[:200]
        return batch, batch[-1]["id"] if batch else cursor


def emit_activity(room_id, row):
    """Push a freshly written activity-log row to everyone viewing the room."""
    room = database.get_room_by_id(room_id)
    if room:
        emit_event(room["room_code"], "activity", dict(row or {}))


def _user_info(request):
    uid = request.session.get("user_id")
    u = database.get_user_by_id(uid) if uid else None
    if not u:
        return None, None, None
    room_code = str(request.GET.get("code") or "").upper()
    room = database.get_room_by_code(room_code)
    access = database.get_member_access(room["id"], u["id"]) if room else None
    info = {"id": u["id"], "name": u["username"], "role": u["role"], "access": access}
    return u, room, info


def handle(request, event, data):
    """Process a client emit exactly like the old Flask Socket.IO handlers."""
    code = str(data.get("code") or request.GET.get("code") or "").upper()
    sid = str(data.get("sid") or "")
    room = database.get_room_by_code(code)
    if not room:
        emit_event(code, "room_error", {"msg": "Room not found"})
        return

    uid = request.session.get("user_id")
    u = database.get_user_by_id(uid) if uid else None
    access = database.get_member_access(room["id"], uid) if uid else None

    if not access:
        return

    if event == "room_join":
        if not u:
            emit_event(code, "room_error", {"msg": "Please log in first"})
            return
        if not access:
            emit_event(code, "room_error", {"msg": "You do not have access to this work"})
            return
        from core.views import ensure_files
        members = touch_presence(code, sid, {
            "id": u["id"], "name": u["username"], "role": u["role"], "access": access,
        })
        # Polling snapshots initialize the joining client; do not replay full files to other tabs.
        return

    if event == "room_leave":
        drop_presence(code, sid)
        return

    if not u or not access:
        emit_event(code, "room_error", {"msg": "Please log in to use this work"}, sender_sid=sid)
        return

    if event == "chat_message":
        msg_type = data.get("type", "general")
        if msg_type not in ("general", "code", "media"):
            msg_type = "general"
        content = data.get("content", "")
        if not isinstance(content, str) or not content.strip():
            return
        saved = database.add_message(room["id"], u["id"], u["username"], msg_type, content[:3 * 1024 * 1024])
        emit_event(code, "chat_new", {"id": saved["id"]} if saved else {})
        return

    if event == "code_change":
        if access == "view":
            emit_event(code, "room_error", {"msg": "You have view-only access to this work"}, sender_sid=sid)
            return
        content = data.get("content", "")
        if not isinstance(content, str) or len(content) > 50000:
            return
        from core.views import safe_path
        path = safe_path(data.get("path"))
        if not path:
            return
        language = str(data.get("language") or "python")[:30]
        database.update_file(room["id"], path, content, language)
        emit_event(code, "code_update", {
            "path": path, "content": content, "language": language,
            "by": u["username"], "v": int(time.time()),
        }, sender_sid=sid)
        return

    if event == "cursor_move":
        emit_event(code, "cursor_update", {
            "id": sid, "name": u["username"], "line": data.get("line"),
            "column": data.get("column"), "path": data.get("path"),
        }, sender_sid=sid)
        return

    if event == "typing":
        emit_event(code, "typing", {"name": u["username"], "typing": bool(data.get("typing"))},
                   sender_sid=sid)
        return

    if event == "note_add":
        if access == "view":
            return
        note = database.add_note(room["id"], u["id"], u["username"],
                                 str(data.get("body") or "")[:2000])
        emit_event(code, "note_new", note, sender_sid=sid)
        return

    if event in ("file_created", "file_deleted", "file_renamed", "share_update"):
        target = "file_list_update" if event.startswith("file") else event
        emit_event(code, target, {"files": database.get_room_files(room["id"]), "data": data},
                   sender_sid=sid)
        return

    emit_event(code, event, data, sender_sid=sid)
