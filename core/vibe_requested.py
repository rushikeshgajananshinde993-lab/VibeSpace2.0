import base64
import os
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_protect
from django.views.decorators.http import require_POST
from django.conf import settings
import database
import config
from core import rt, views

@require_POST
@csrf_protect
@views.login_required
def chat_delete(request):
    d = views.body(request)
    room, err = views.room_for(request, d.get("room_code"))
    if err: return err
    try: mid = int(d.get("id"))
    except (ValueError, TypeError): return JsonResponse({"error":"Invalid message"},status=400)
    scope = d.get("scope")
    if scope not in ("me", "everyone"): return JsonResponse({"error":"Invalid delete option"},status=400)
    if not database.delete_chat_message(room["id"],mid,views.uid(request),scope):
        return JsonResponse({"error":"Message unavailable or permission denied"},status=403)
    if scope == "everyone": rt.emit_event(room["room_code"],"chat_deleted",{})
    return JsonResponse({"ok":True})

TEXT_LANG = {"py":"python","html":"html","htm":"html","css":"css","js":"javascript","java":"java","cs":"csharp","json":"plaintext","txt":"plaintext","md":"plaintext","xml":"plaintext","csv":"plaintext"}
IMAGE_MIME = {"png":"image/png","jpg":"image/jpeg","jpeg":"image/jpeg","gif":"image/gif","webp":"image/webp"}

def image_valid(ext, data):
    if ext=="png": return data.startswith(b"\x89PNG\r\n\x1a\n")
    if ext in ("jpg","jpeg"): return data.startswith(b"\xff\xd8\xff")
    if ext=="gif": return data.startswith((b"GIF87a",b"GIF89a"))
    if ext=="webp": return data[:4]==b"RIFF" and data[8:12]==b"WEBP"
    return False

@require_POST
@csrf_protect
@views.login_required
def file_import(request):
    room, err=views.room_for(request,request.POST.get("room_code"),edit=True)
    if err: return err
    f=request.FILES.get("file")
    path=views.safe_path(request.POST.get("path"))
    if not f or not path: return JsonResponse({"error":"Invalid file or path"},status=400)
    parts=path.split("/")
    if any(p.startswith(".") or p.lower() in ("venv","node_modules","__pycache__") for p in parts):
        return JsonResponse({"error":"Hidden or dependency files cannot be imported"},status=400)
    ext=path.rsplit(".",1)[-1].lower()
    if ext not in TEXT_LANG and ext not in IMAGE_MIME: return JsonResponse({"error":"Unsupported file type"},status=400)
    if f.size>2*1024*1024: return JsonResponse({"error":"Maximum image size is 2 MB"},status=400)
    raw=f.read()
    if ext in IMAGE_MIME:
        if not image_valid(ext,raw): return JsonResponse({"error":"Invalid image file"},status=400)
        content="data:"+IMAGE_MIME[ext]+";base64,"+base64.b64encode(raw).decode("ascii")
        lang="image"
    else:
        try: content=raw.decode("utf-8-sig")
        except UnicodeError: return JsonResponse({"error":"Text must be UTF-8"},status=400)
        if len(content)>config.MAX_CODE_CHARS or "\x00" in content: return JsonResponse({"error":"Text file too large or binary"},status=400)
        lang=TEXT_LANG[ext]
    # Atomic collision/quota checks; never overwrite an existing file.
    conn=database.connect()
    try:
        with conn:
            conn.execute("BEGIN IMMEDIATE")
            if conn.execute("SELECT 1 FROM room_files WHERE room_id=? AND path=?",(room["id"],path)).fetchone():
                return JsonResponse({"error":"File already exists"},status=409)
            total,count=conn.execute("SELECT COALESCE(SUM(LENGTH(content)),0),COUNT(*) FROM room_files WHERE room_id=?",(room["id"],)).fetchone()
            if total+len(content)>8*1024*1024 or count+len(parts)>250: return JsonResponse({"error":"Room file storage limit reached"},status=400)
            for i in range(1,len(parts)):
                parent="/".join(parts[:i])
                row=conn.execute("SELECT kind FROM room_files WHERE room_id=? AND path=?",(room["id"],parent)).fetchone()
                if row and row["kind"]!="folder": return JsonResponse({"error":"Parent is not a folder"},status=409)
                if not row: conn.execute("INSERT INTO room_files(room_id,kind,path,content,language) VALUES(?, 'folder', ?, '', '')",(room["id"],parent))
            conn.execute("INSERT INTO room_files(room_id,kind,path,content,language) VALUES(?, 'file', ?, ?, ?)",(room["id"],path,content,lang))
    finally: conn.close()
    files=database.get_room_files(room["id"])
    rt.emit_event(room["room_code"],"file_list_update",{"files":files})
    return JsonResponse({"ok":True,"files":files,"path":path})
