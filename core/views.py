"""VibeSpace Django views - same URLs and JSON contracts as the proven Flask app."""
import io
import json
import os
import uuid
import zipfile
from datetime import datetime
from functools import wraps
from urllib.parse import urlencode
from django.utils.http import url_has_allowed_host_and_scheme

from django.http import HttpResponse, JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.csrf import csrf_exempt, csrf_protect, ensure_csrf_cookie
from django.views.decorators.http import require_POST
from django.middleware.csrf import rotate_token

import ai_engine
import code_runner
import config
import database
from core import rt


# ---------------------------------------------------------------- helpers
def body(request):
    try:
        return json.loads(request.body or b"{}")
    except Exception:
        return {}


def uid(request):
    return request.session.get("user_id")


def user(request):
    return database.get_user_by_id(uid(request)) if uid(request) else None


def safe_next(request):
    """Only allow local redirects (never an external site)."""
    target = request.POST.get("next") or request.GET.get("next") or ""
    if target.startswith("/") and url_has_allowed_host_and_scheme(target, allowed_hosts=set()):
        return target
    return "/dashboard"


def login_required(fn):
    @wraps(fn)
    def wrap(request, *a, **kw):
        if not user(request):
            return redirect("/login?" + urlencode({"next": request.get_full_path()}))
        return fn(request, *a, **kw)
    return wrap


def admin_required(fn):
    @wraps(fn)
    def wrap(request, *a, **kw):
        u = user(request)
        if not u:
            return redirect("/login")
        if u["role"] != "admin":
            return HttpResponse("Forbidden", status=403)
        return fn(request, *a, **kw)
    return wrap


def access_of(room, u):
    return database.get_member_access(room["id"], u["id"]) if u else None


def room_for(request, code, edit=False):
    room = database.get_room_by_code(str(code or "").upper().strip())
    if not room:
        return None, JsonResponse({"error": "Room not found"}, status=404)
    a = access_of(room, user(request))
    if a is None or (edit and a == "view"):
        return None, JsonResponse({"error": "You do not have access to this room"}, status=403)
    return room, None


def ctx(request, **extra):
    d = {
        "app_name": config.APP_NAME,
        "app_tagline": config.APP_TAGLINE,
        "app_version": config.APP_VERSION,
        "user": user(request),
    }
    d.update(extra)
    return d


def safe_path(raw):
    path = str(raw or "").strip().replace("\\", "/").strip("/")
    if not path or len(path) > 200 or path.startswith(".") or ".." in path.split("/"):
        return None
    import re
    if not all(re.match(r"^[A-Za-z0-9_\-\. ]+$", p) and p not in (".", "..") for p in path.split("/")):
        return None
    return path


# ---------------------------------------------------------------- pages
def home(request):
    return render(request, "index.html", ctx(request, tagline=config.APP_TAGLINE, version=config.APP_VERSION))


def health(request):
    return JsonResponse({"status": "ok", "app": config.APP_NAME})


@csrf_protect
def register(request):
    if user(request):
        return redirect(safe_next(request))
    error = None
    if request.method == "POST":
        username = (request.POST.get("username") or "").strip()
        email = (request.POST.get("email") or "").strip()
        password = request.POST.get("password") or ""
        confirm = request.POST.get("confirm") or ""
        if len(username) < 3 or len(username) > 20:
            error = "Username must be between 3 and 20 characters."
        elif not all(c.isalnum() or c in "_-" for c in username):
            error = "Username can only contain letters, numbers, _ and -."
        elif "@" not in email or "." not in email:
            error = "Please enter a valid email address."
        elif len(password) < 4:
            error = "Password must be at least 4 characters."
        elif password != confirm:
            error = "Passwords do not match."
        elif database.get_user_by_username(username):
            error = "That username is already taken."
        else:
            # Django's own password hasher (salted PBKDF2).
            from django.contrib.auth.hashers import make_password
            role = "admin" if database.count_users() == 0 else "user"
            if database.create_user(username, email, make_password(password), role):
                u = database.get_user_by_username(username)
                request.session.flush()
                rotate_token(request)
                request.session["user_id"] = u["id"]
                request.session["username"] = u["username"]
                request.session["role"] = u["role"]
                return redirect(safe_next(request))
            error = "Something went wrong while creating the account."
    return render(request, "register.html", ctx(request, error=error, next_url=safe_next(request)))


@csrf_protect
def login(request):
    if user(request):
        return redirect(safe_next(request))
    error = None
    if request.method == "POST":
        username = (request.POST.get("username") or "").strip()
        password = request.POST.get("password") or ""
        from django.contrib.auth.hashers import check_password, make_password
        u = database.get_user_by_username(username)
        valid = False
        if u:
            try:
                valid = check_password(password, u["password_hash"])
            except Exception:
                valid = False
            if not valid:
                # Accounts created by the earlier Flask version still work.
                try:
                    from werkzeug.security import check_password_hash
                    valid = check_password_hash(u["password_hash"], password)
                    if valid:
                        database.update_password_hash(u["id"], make_password(password))
                except Exception:
                    valid = False
        if not valid:
            error = "Invalid username or password."
        else:
            request.session.flush()
            rotate_token(request)
            request.session["user_id"] = u["id"]
            request.session["username"] = u["username"]
            request.session["role"] = u["role"]
            request.session.set_expiry(60 * 60 * 24 * 30)
            return redirect(safe_next(request))
    return render(request, "login.html", ctx(request, error=error, next_url=safe_next(request)))


@require_POST
@csrf_protect
def logout(request):
    request.session.flush()
    return redirect("/")


@login_required
def dashboard(request):
    u = user(request)
    return render(request, "dashboard.html", ctx(
        request,
        my_rooms=database.get_rooms_for_user(u["id"]),
        all_rooms=[],
        tool_status=code_runner.tool_status(),
    ))


@csrf_exempt
@login_required
def room_create(request):
    u = user(request)
    if request.method != "POST":
        return redirect("/dashboard")
    name = (request.POST.get("name") or "").strip() or "New Room"
    code = uuid.uuid4().hex[:12].upper()
    while database.get_room_by_code(code):
        code = uuid.uuid4().hex[:12].upper()
    room = database.create_room(code, name[:60], owner_id=u["id"])
    database.add_room_member(room["id"], user_id=u["id"], access_level="edit")
    database.log_activity(room["id"], u["id"], u["username"], "work_created", "Created the work '%s'" % name)
    ensure_files(room)
    return redirect("/room/" + room["room_code"])


@login_required
def join(request, room_code=None):
    u = user(request)
    from urllib.parse import urlsplit, parse_qs

    raw = (room_code or request.GET.get("code") or request.POST.get("code") or "").strip()
    token = request.GET.get("token")

    if raw.lower().startswith(("https://", "http://")) or raw.startswith("/"):
        parsed = urlsplit(raw)
        parts = parsed.path.strip("/").split("/")
        query = parse_qs(parsed.query)

        if len(parts) == 2 and parts[0].lower() == "s":
            return redirect("share_landing", token=parts[1].lower())

        if len(parts) == 2 and parts[0].lower() in ("join", "room"):
            raw = parts[1]
        elif parts == ["join"]:
            raw = query.get("code", [""])[0]
        else:
            raw = ""

        token = query.get("token", [token])[0]

    code = raw.upper().strip()
    room = database.get_room_by_code(code)

    if not room and not token and raw:
        share = database.get_share_by_token(raw.lower())
        if share:
            return redirect("share_landing", token=share["token"])
    if not room:
        return render(request, "dashboard.html", ctx(request, error="Room not found.",
                      my_rooms=database.get_rooms_for_user(u["id"]),
                      all_rooms=[], tool_status=code_runner.tool_status()))
    access = access_of(room, u)
    if token:
        share = database.get_share_by_token(token)
        if not share or share["room_id"] != room["id"] or share["revoked"] or (share.get("expires_at") and share["expires_at"] <= datetime.now().strftime("%Y-%m-%d %H:%M:%S")):
            return HttpResponse("Invalid, expired or revoked invite.", status=403)
        if access is None:
            access = share["permission"]
            database.add_room_member(room["id"], user_id=u["id"], display_name=u["username"], access_level=access)
            database.touch_share(share["id"])
    elif access is None:
        # The room code is an edit invitation; do not publish codes to nonmembers.
        access = "edit"
        database.add_room_member(room["id"], user_id=u["id"], display_name=u["username"], access_level=access)
    return redirect("/room/" + room["room_code"])


@login_required
@ensure_csrf_cookie
def editor(request, room_code):
    u = user(request)
    room = database.get_room_by_code(room_code.upper())
    if not room:
        return HttpResponse("Room not found.", status=404)
    access = access_of(room, u)
    if not access:
        return HttpResponse("Forbidden", status=403)
    files = ensure_files(room)
    paths = [f["path"] for f in files if f["kind"] == "file" and f["language"] != "image"]
    active = safe_path(request.GET.get("file", ""))
    if not active or active not in paths:
        active = paths[0] if paths else ""
    cur = next((f for f in files if f["path"] == active), None)
    return render(request, "editor.html", ctx(
        request, room=room, access=access, read_only=(access == "view"),
        files=files, active_path=active,
        initial_language=(cur["language"] if cur else "python"),
        versions=database.get_versions(room["id"])[:20],
        members=database.get_room_members(room["id"]),
        shares=database.get_shares_for_room(room["id"]),
        activity=database.get_activity(room["id"], limit=40),
        notes=database.get_notes(room["id"], limit=30),
        languages=ai_engine.get_language_list(),
    ))


def ensure_files(room):
    files = database.get_room_files(room["id"])
    if files:
        return files
    latest = database.get_latest_version(room["id"])
    language, content = "python", ai_engine.TEMPLATES["python"]["code"]
    if latest:
        language, content = latest["language"], latest["code"]
    path = "main." + {"python": "py", "html": "html", "java": "java", "csharp": "cs"}.get(language, "py")
    database.create_file(room["id"], "file", path, content, language)
    return database.get_room_files(room["id"])


@login_required
def work_history(request, room_id):
    u = user(request)
    room = database.get_room_by_id(room_id)
    if not room or not access_of(room, u):
        return HttpResponse("Not found.", status=404)
    subs = database.get_form_submissions(room_id)
    for s in subs:
        try:
            s["fields"] = json.loads(s["fields"])
        except Exception:
            s["fields"] = {}
    return render(request, "history.html", ctx(
        request, room=room, access=access_of(room, u), is_owner=(access_of(room, u) == "owner"),
        shares=database.get_shares_for_room(room_id), versions=database.get_versions(room_id),
        activity=database.get_activity(room_id, limit=300), notes=database.get_notes(room_id, limit=100),
        messages=database.get_messages(room_id, limit=50, user_id=u["id"]), members=database.get_room_members(room_id),
        submissions=subs,
    ))


def share_landing(request, token):
    share = database.get_share_by_token(token)
    if not share:
        return render(request, "share.html", ctx(request, share=None, room=None)), 404
    room = database.get_room_by_id(share["room_id"])
    if share["revoked"] or not room or (share.get("expires_at") and share["expires_at"] <= datetime.now().strftime("%Y-%m-%d %H:%M:%S")):
        return render(request, "share.html", ctx(request, share=share, room=room, revoked=True)), 410
    if uid(request) and database.is_room_member(room["id"], uid(request)):
        return redirect("/room/" + room["room_code"])
    return render(request, "share.html", ctx(request, share=share, room=room, needs_join=True))


@login_required
def review(request, room_id):
    u = user(request)
    room = database.get_room_by_id(room_id)
    if not room or not access_of(room, u):
        return HttpResponse("Not found.", status=404)
    files = [f for f in database.get_room_files(room_id) if f["kind"] == "file"]
    code_text, language = "", "python"
    if files:
        code_text, language = files[0]["content"], files[0]["language"]
    report = ai_engine.review_code(code_text, language) if code_text else None
    return render(request, "review.html", ctx(request, room=room, report=report,
                  code_text=code_text[:2000], language=language))


@admin_required
def admin(request):
    return render(request, "admin.html", ctx(
        request,
        users=database.get_users_safe(), rooms=database.get_all_rooms(),
        stats={
            "users": database.count_users(), "rooms": database.count_rooms(),
            "messages": database.count_messages(), "versions": database.count_versions(),
            "shares": database.count_shares(), "activity": database.count_activity(),
            "notes": database.count_notes(), "forms": database.count_form_submissions(),
        },
        db_path=config.db_path(), tool_status=code_runner.tool_status(),
    ))


# ---------------------------------------------------------------- JSON APIs
@login_required
def api_languages(request):
    return JsonResponse(ai_engine.get_language_list(), safe=False)


@login_required
def api_members(request, room_code):
    room, err = room_for(request, room_code)
    return err or JsonResponse({"members": database.get_room_members(room["id"])})


@login_required
def api_versions(request, room_code):
    room, err = room_for(request, room_code)
    return err or JsonResponse({"versions": database.get_versions(room["id"])})


@login_required
def api_messages(request, room_code):
    room, err = room_for(request, room_code)
    return err or JsonResponse({"messages": database.get_messages(room["id"], limit=100, user_id=uid(request))})


@login_required
def api_activity(request, room_code):
    room, err = room_for(request, room_code)
    return err or JsonResponse({"activity": database.get_activity(room["id"], limit=300)})


@csrf_exempt
@login_required
def api_version_save(request):
    u = user(request)
    d = body(request)
    room, err = room_for(request, d.get("room_code"), edit=True)
    if err:
        return err
    lang = d.get("language", "python")
    snap = {"v": 1, "language": lang, "files": {
        f["path"]: {"content": f["content"], "language": f["language"]}
        for f in database.get_room_files(room["id"]) if f["kind"] == "file"}}
    v = database.save_code_version(room["id"], u["id"], u["username"], json.dumps(snap), lang)
    database.log_activity(room["id"], u["id"], u["username"], "version_saved", "Saved a version snapshot")
    return JsonResponse({"ok": True, "version": v, "versions": database.get_versions(room["id"])[:20]})


@csrf_exempt
@login_required
def api_version_restore(request):
    u = user(request)
    d = body(request)
    try:
        vid = int(d.get("version_id", 0))
    except Exception:
        return JsonResponse({"error": "Bad version id"}, status=400)
    v = database.get_version_by_id(vid)
    if not v:
        return JsonResponse({"error": "Version not found"}, status=404)
    room = database.get_room_by_id(v["room_id"])
    if not room or not access_of(room, u) or access_of(room, u) == "view":
        return JsonResponse({"error": "No access"}, status=403)
    database.delete_all_files(room["id"])
    try:
        snap = json.loads(v["code"])
        for path, data in snap.get("files", {}).items():
            clean = safe_path(path)
            if clean:
                database.create_file(room["id"], "file", clean, data.get("content", ""), data.get("language", "python"))
    except Exception:
        database.create_file(room["id"], "file", "main.py", v.get("code", ""), v.get("language", "python"))
    database.log_activity(room["id"], u["id"], u["username"], "version_restored", "Restored a version")
    return JsonResponse({"ok": True})


@login_required
def api_files(request, room_code):
    room, err = room_for(request, room_code)
    if err:
        return err
    ensure_files(room)
    return JsonResponse({"files": database.get_room_files(room["id"])})


@csrf_exempt
@login_required
def api_file_create(request):
    u = user(request)
    d = body(request)
    room, err = room_for(request, d.get("room_code"), edit=True)
    if err:
        return err
    path = safe_path(d.get("path"))
    kind = d.get("kind", "file")
    if not path or kind not in ("file", "folder"):
        return JsonResponse({"error": "Invalid name"}, status=400)
    if database.get_file(room["id"], path):
        return JsonResponse({"error": "That name already exists"}, status=400)
    parent = path.rsplit("/", 1)[0] if "/" in path else ""
    if parent:
        parts = parent.split("/")
        for i in range(1, len(parts) + 1):
            existing = database.get_file(room["id"], "/".join(parts[:i]))
            if existing and existing["kind"] != "folder":
                return JsonResponse({"error": "A file cannot contain another file"}, status=400)
        database.ensure_folder_chain(room["id"], parent)
    lang = "python" if kind == "file" else ""
    if kind == "file":
        ext = path.rsplit(".", 1)[-1].lower()
        lang = {"py": "python", "html": "html", "css": "css", "js": "javascript",
                "java": "java", "cs": "csharp"}.get(ext, "python")
    if not database.create_file(room["id"], kind, path, "", lang):
        return JsonResponse({"error": "That name already exists"}, status=409)
    database.log_activity(room["id"], u["id"], u["username"], "file_created", "Created %s '%s'" % (kind, path))
    rt.emit_event(room["room_code"], "file_list_update", {"files": database.get_room_files(room["id"])})
    return JsonResponse({"ok": True, "files": database.get_room_files(room["id"]), "path": path})


@csrf_exempt
@login_required
def api_file_save(request):
    d = body(request)
    room, err = room_for(request, d.get("room_code"), edit=True)
    if err:
        return err
    path = safe_path(d.get("path"))
    content = d.get("content", "")
    if not path or not isinstance(content, str) or len(content) > config.MAX_CODE_CHARS:
        return JsonResponse({"error": "File missing or too large"}, status=400)
    if not database.update_file(room["id"], path, content, d.get("language")):
        return JsonResponse({"error": "File not found"}, status=404)
    rt.emit_event(room["room_code"], "code_update", {"path": path, "content": content, "language": d.get("language"), "by": user(request)["username"]}, sender_sid=d.get("sid"))
    return JsonResponse({"ok": True})


@csrf_exempt
@login_required
def api_file_rename(request):
    u = user(request)
    d = body(request)
    room, err = room_for(request, d.get("room_code"), edit=True)
    if err:
        return err
    old, new = safe_path(d.get("old_path")), safe_path(d.get("new_path"))
    if not old or not new or not database.get_file(room["id"], old):
        return JsonResponse({"error": "Not found"}, status=404)
    database.rename_file(room["id"], old, new)
    database.log_activity(room["id"], u["id"], u["username"], "file_renamed", "Renamed '%s' to '%s'" % (old, new))
    rt.emit_event(room["room_code"], "file_list_update", {"files": database.get_room_files(room["id"])})
    return JsonResponse({"ok": True, "files": database.get_room_files(room["id"])})


@csrf_exempt
@login_required
def api_file_delete(request):
    u = user(request)
    d = body(request)
    room, err = room_for(request, d.get("room_code"), edit=True)
    if err:
        return err
    path = safe_path(d.get("path"))
    if not path or not database.get_file(room["id"], path):
        return JsonResponse({"error": "Not found"}, status=404)
    database.delete_file(room["id"], path)
    database.log_activity(room["id"], u["id"], u["username"], "file_deleted", "Deleted '%s'" % path)
    ensure_files(room)
    rt.emit_event(room["room_code"], "file_list_update", {"files": database.get_room_files(room["id"])})
    return JsonResponse({"ok": True, "files": database.get_room_files(room["id"])})


@csrf_exempt
@login_required
def api_run(request):
    u = user(request)
    d = body(request)
    room, err = room_for(request, d.get("room_code"), edit=True)
    if err:
        return err
    result = code_runner.run_code(d.get("language", "python"), d.get("code", ""))
    database.log_activity(room["id"], u["id"], u["username"], "code_run", "Ran %s code" % d.get("language", "python"))
    return JsonResponse(result)


@csrf_exempt
@login_required
def api_template(request):
    t = ai_engine.TEMPLATES.get(body(request).get("language", "python"))
    return JsonResponse({"ok": True, "language": body(request).get("language"), "code": t["code"]}) if t else JsonResponse({"error": "Unknown template"}, status=404)


@csrf_exempt
@login_required
def api_analyze(request):
    u = user(request)
    d = body(request)
    code = d.get("code", "")
    if not isinstance(code, str) or len(code) > config.MAX_CODE_CHARS:
        return JsonResponse({"error": "Code missing or too large"}, status=400)
    findings = ai_engine.analyze_code(code, d.get("language", "python"))
    room = database.get_room_by_code(str(d.get("room_code") or "").upper())
    if room and access_of(room, u):
        database.log_activity(room["id"], u["id"], u["username"], "analyzed",
                              "AI analysis: %d finding(s)" % len(findings))
    return JsonResponse({"ok": True, "findings": findings})


@csrf_exempt
@login_required
def api_note(request):
    u = user(request)
    d = body(request)
    room, err = room_for(request, d.get("room_code"))
    if err:
        return err
    note = database.add_note(room["id"], u["id"], u["username"], (d.get("body") or "").strip()[:2000])
    return JsonResponse({"ok": True, "note": note})


@csrf_exempt
@login_required
def api_shares(request, room_code):
    u = user(request)
    room, err = room_for(request, room_code)
    if err:
        return err
    if request.method == "GET":
        return JsonResponse({"shares": database.get_shares_for_room(room["id"])})
    if access_of(room, u) == "view":
        return JsonResponse({"error": "View-only cannot create links"}, status=403)
    d = body(request)
    perm = d.get("permission", "edit")
    if perm not in ("view", "edit"):
        return JsonResponse({"error": "Permission must be view or edit"}, status=400)
    share = database.create_share(room["id"], uuid.uuid4().hex[:12], perm, u["id"], u["username"], (d.get("label") or "").strip()[:60] or None)
    database.log_activity(room["id"], u["id"], u["username"], "share_created", "Created a '%s' share link" % perm)
    return JsonResponse({"ok": True, "share": share})


@csrf_exempt
@login_required
def api_revoke(request, share_id):
    conn = database.connect()
    row = conn.execute("SELECT * FROM room_shares WHERE id = ?", (share_id,)).fetchone()
    conn.close()
    if not row:
        return JsonResponse({"error": "Share not found"}, status=404)
    room = database.get_room_by_id(row["room_id"])
    u = user(request)
    # Only the work owner (or a site admin) may revoke a share link.
    if not room or not u or (access_of(room, u) != "owner" and u["role"] != "admin"):
        return JsonResponse({"error": "Only the owner can revoke this link"}, status=403)
    database.set_share_revoked(share_id, True)
    database.log_activity(room["id"], u["id"], u["username"], "share_revoked",
                          "Revoked a share link")
    return JsonResponse({"ok": True, "shares": database.get_shares_for_room(room["id"])})


@login_required
def api_status(request):
    return JsonResponse({"status": "ok", "app": config.APP_NAME, "tools": code_runner.tool_status()})


@csrf_exempt
@login_required
def api_search(request):
    d = body(request)
    room, err = room_for(request, d.get("room_code"))
    if err:
        return err
    q = (d.get("query") or "").strip().lower()
    matches = []
    for f in database.get_room_files(room["id"]):
        if f["kind"] != "file":
            continue
        for n, line in enumerate((f["content"] or "").split("\n"), 1):
            if q and q in line.lower():
                matches.append({"path": f["path"], "line": n, "content": line.strip()[:200],
                                "language": f["language"]})
    return JsonResponse({"ok": True, "matches": matches[:100], "total": len(matches), "query": q})


@login_required
def api_export(request, room_code):
    room, err = room_for(request, room_code)
    if err:
        return err
    files = [f for f in database.get_room_files(room["id"]) if f["kind"] == "file"]
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in files:
            if f["language"] == "image":
                import base64
                z.writestr(f["path"], base64.b64decode(f["content"].split(",", 1)[1]))
            else:
                z.writestr(f["path"], f["content"] or "")
        z.writestr("README.txt", "VibeSpace export\nRoom: %s\nFiles: %d\n" % (room["name"], len(files)))
    buf.seek(0)
    resp = HttpResponse(buf.getvalue(), content_type="application/zip")
    resp["Content-Disposition"] = 'attachment; filename="VibeSpace_%s.zip"' % room["room_code"]
    return resp


@login_required
def api_stats(request, room_code):
    room, err = room_for(request, room_code)
    if err:
        return err
    all_items = database.get_room_files(room["id"])
    files = [f for f in all_items if f["kind"] == "file"]
    folders = [f for f in all_items if f["kind"] == "folder"]
    languages = {}
    for f in files:
        lang = f["language"] or "python"
        languages[lang] = languages.get(lang, 0) + 1
    largest = max(files, key=lambda f: len(f["content"] or ""), default=None)
    return JsonResponse({"ok": True, "stats": {
        "files": len(files), "folders": len(folders),
        "total_lines": sum(len((f["content"] or "").split("\n")) for f in files),
        "total_chars": sum(len(f["content"] or "") for f in files),
        "languages": languages,
        "largest_file": ({"path": largest["path"],
                          "chars": len(largest["content"] or "")} if largest else None),
    }})


@login_required
def api_snippets(request):
    from core.snippets import SNIPPETS
    return JsonResponse({"ok": True, "snippets": SNIPPETS})


@login_required
def api_feature_status(request):
    return JsonResponse({"ok": True, "app": config.APP_NAME,
                         "features": ["search", "export", "stats", "snippets", "themes",
                                      "command_palette", "form_storage"]})


@csrf_exempt
@login_required
def api_form_submit(request):
    d = body(request) if request.content_type == "application/json" else request.POST.dict()
    room, err = room_for(request, d.get("room_code"))
    if err:
        return err
    fields = d.get("fields") if isinstance(d.get("fields"), dict) else {
        k: v for k, v in d.items() if k not in ("room_code", "form_name")}
    clean = {str(k)[:60]: str(v)[:2000] for k, v in list(fields.items())[:60]}
    row = database.add_form_submission(room["id"], str(d.get("form_name") or "form")[:80],
                                       json.dumps(clean), uid(request), request.session.get("username"))
    return JsonResponse({"ok": True, "id": row["id"] if row else None, "message": "Form data saved to this work."})


@login_required
def api_submissions(request, room_code):
    room, err = room_for(request, room_code)
    if err:
        return err
    rows = database.get_form_submissions(room["id"])
    for r in rows:
        try:
            r["fields"] = json.loads(r["fields"])
        except Exception:
            r["fields"] = {}
    return JsonResponse({"ok": True, "submissions": rows})


# ---------------------------------------------------------------- realtime
@login_required
def rt_poll(request):
    code = request.GET.get("code", "")
    try:
        since = int(request.GET.get("since", 0))
    except Exception:
        since = 0
    sid = request.GET.get("sid", "")
    u = user(request)
    room = database.get_room_by_code(str(code or "").upper())
    access = database.get_member_access(room["id"], u["id"]) if (room and u) else None
    if not access:
        return JsonResponse({"error": "No room access"}, status=403)
    info = ({"id": u["id"], "name": u["username"], "role": u["role"], "access": access}
            if u else None)
    events, cursor = rt.poll(code, since, sid=sid, info=info)
    events = [dict(e, data={}) if e["event"] == "chat_new" else e for e in events]
    result = {"ok": True, "events": events, "cursor": cursor}
    if since < 0 or since > cursor:
        result["snapshot"] = {"files": ensure_files(room), "members": rt.touch_presence(code, sid, info), "access": access, "read_only": access == "view"}
    return JsonResponse(result)


@csrf_exempt
@login_required
def rt_emit(request):
    d = body(request)
    event = d.get("event", "")
    if not event or len(event) > 60:
        return JsonResponse({"error": "Bad event"}, status=400)
    rt.handle(request, event, d)
    return JsonResponse({"ok": True})

