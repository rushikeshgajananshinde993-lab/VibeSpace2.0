/* collaboration.js - real-time room sync via Socket.IO.
 *
 * Broadcasts code changes and cursor positions to everyone in the room,
 * updates the collaborators panel and remote cursors.
 *
 * Honest limitation: this is simple "last-change-wins" sync, not a CRDT.
 * Two people editing the exact same spot simultaneously may overwrite
 * each other - we document this clearly.
 */

(function () {
    "use strict";

    var APP = window.APP;
    var socket = null;
    var remoteCursors = {};   // sid -> decoration ids
    var readOnly = !!APP.readOnly;

    try {
        // WebSocket first: polling holds an HTTP connection open for ~25s,
        // which starves Monaco's script requests on reload (Chrome allows
        // only 6 connections per host). Polling stays as a fallback.
        socket = window.io({ transports: ["websocket", "polling"] });
    } catch (e) {
        console.error("Socket.IO client missing", e);
        return;
    }
    window.SOCKET = socket;

    /* ---- Join room ----
     * We join through our own "room_join" event so the server can also
     * send us the current code + member list (nice for newcomers).
     */
    socket.on("connect", function () {
        socket.emit("room_join", { code: APP.roomCode });
    });

    socket.on("room_joined", function (data) {
        if (data.files && window.FILES) {
            FILES.load(data.files);          // full file tree (folders + files)
        } else if (typeof data.code === "string" && data.code.length > 0 && window.VS) {
            window.VS.setCode(data.code);    // fallback for old servers
        }
        if (data.members) { renderMembers(data.members); }
        if (data.read_only) { toast("You have view-only access to this work"); }
    });

    socket.on("members_update", function (data) {
        renderMembers(data.members || []);
    });

    /* Receive code edited by someone else. Each event names the file it
       belongs to - we only touch the editor when it is the open file. */
    socket.on("code_update", function (data) {
        if (!window.FILES) { return; }
        FILES.applyRemote(data.path, data.content, data.by);
    });

    /* The file tree changed (someone added / renamed / deleted / restored). */
    socket.on("file_list_update", function (data) {
        if (window.FILES && data.files) { FILES.load(data.files); }
    });

    /* Receive a cursor position from a teammate. */
    socket.on("cursor_update", function (data) {
        if (!window.VS) { return; }
        var monaco = window.VS.getMonaco();
        var editor = window.VS.getEditor();
        if (!monaco || !editor) { return; }
        drawRemoteCursor(data);
    });

    socket.on("room_error", function (data) {
        toast(data.msg || "Room error");
    });

    socket.on("connect_error", function () {
        toast("Socket connection failed - collaboration disabled");
        setConn("● Offline", "offline");
    });

    /* Live connection indicator in the status bar */
    function setConn(text, cls) {
        var el = document.getElementById("sb-conn");
        if (!el) { return; }
        el.textContent = text;
        el.className = "sb-item sb-conn " + (cls || "");
    }
    socket.on("connect", function () { setConn("● Live", "live"); });
    socket.on("disconnect", function () { setConn("● Reconnecting…", "offline"); });

    /* ---- Send code changes (debounced by editor.js) ----
     * The file path travels with the content so the server knows WHICH
     * file to auto-save, and teammates know which tab to refresh.
     */
    document.addEventListener("vibe:code-changed", function (e) {
        if (readOnly) { return; }
        var path = e.detail.path || (window.FILES && FILES.getActivePath()) || null;
        if (!path) { return; }
        fetch("/api/file/save", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({room_code:APP.roomCode,path:path,content:e.detail.code,language:e.detail.language || APP.language,sid:socket && socket.id})}).then(function(r){return r.json();}).then(function(result){if(!result.ok){throw new Error(result.error || "Save failed");} var el=document.getElementById("sb-saved"); if(el){el.textContent="Saved ✓";}}).catch(function(){var el=document.getElementById("sb-saved"); if(el){el.textContent="Save failed";} toast("Could not save file");});
    });

    /* ---- Send cursor moves ---- */
    document.addEventListener("vibe:cursor-moved", function (e) {
        if (!socket || !socket.connected || !APP.roomCode) { return; }
        socket.emit("cursor_move", {
            code: APP.roomCode,
            line: e.detail.line,
            column: e.detail.column
        });
    });

    /* ---- Collaborators panel ---- */
    function renderMembers(members) {
        var box = document.getElementById("members-list");
        if (!box) { return; }
        document.getElementById("members-count").textContent = members.length;
        var online = members.length + " online";
        document.getElementById("online-count").textContent = online;
        var sbOnline = document.getElementById("sb-online");
        if (sbOnline) { sbOnline.textContent = online; }

        box.innerHTML = "";
        if (!members.length) {
            box.innerHTML = "<p class='hint'>No one else online yet.<br>Use <b>Share</b> to invite someone.</p>";
            return;
        }
        members.forEach(function (m) {
            var row = document.createElement("div");
            row.className = "member-row";
            var dot = document.createElement("span");
            dot.className = "member-dot";
            var name = document.createElement("span");
            name.textContent = m.name || "Guest";
            if (m.id === (APP.user ? APP.user.id : null)) { name.textContent += " (you)"; }
            row.appendChild(dot);
            row.appendChild(name);
            if (m.access && m.access !== "owner") {
                var tag = document.createElement("span");
                tag.className = "pill pill-" + m.access;
                tag.textContent = m.access;
                row.appendChild(tag);
            }
            box.appendChild(row);
        });
    }

    /* ---- Remote cursors (Monaco decorations) ----
     * Each teammate gets a colored vertical line + name label at their
     * live cursor position.
     */
    var colors = ["#ff6b6b", "#34d399", "#fbbf24", "#7c5cff", "#22d3ee", "#f472b6"];

    function drawRemoteCursor(data) {
        var monaco = window.VS.getMonaco();
        var editor = window.VS.getEditor();
        var model = editor.getModel();
        if (!data.line || !data.column || data.id === socket.id) { return; }

        var range = new monaco.Range(data.line, data.column, data.line, data.column);
        var color = colors[(data.id || "").length % colors.length];

        var deco = editor.deltaDecorations(
            (remoteCursors[data.id] && remoteCursors[data.id].deco) || [],
            [{
                range: range,
                options: {
                    isWholeLine: false,
                    className: "remote-cursor",
                    beforeContentClassName: "remote-cursor-part",
                    hoverMessage: { value: data.name }
                }
            }]
        );

        // Label widget
        if (remoteCursors[data.id]) {
            editor.removeContentWidget(remoteCursors[data.id].widget);
        }
        var widget = {
            getId: function () { return "cur-" + data.id; },
            getDomNode: function () {
                if (!widget._node) {
                    var node = document.createElement("span");
                    node.className = "remote-label";
                    node.style.background = color;
                    node.style.color = "#000";
                    node.textContent = data.name;
                    widget._node = node;
                }
                return widget._node;
            },
            getPosition: function () {
                return { position: range.getStartPosition(), preference: [monaco.editor.ContentWidgetPositionPreference.ABOVE] };
            }
        };
        editor.addContentWidget(widget);
        remoteCursors[data.id] = { deco: deco, widget: widget };

        // Prevent infinite accumulation: cap total remote cursors
        var keys = Object.keys(remoteCursors);
        if (keys.length > 12) {
            var oldest = keys[0];
            editor.removeContentWidget(remoteCursors[oldest].widget);
            editor.deltaDecorations(remoteCursors[oldest].deco, []);
            delete remoteCursors[oldest];
        }
    }

})();

/* ---- Shared helpers used by multiple scripts ---- */
function toast(msg) {
    var el = document.getElementById("toast");
    if (!el) { return; }
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove("show"); }, 2200);
}

function togglePanel(head) {
    var body = head.parentElement.querySelector(".panel-body");
    var box = head.parentElement;
    box.classList.toggle("collapsed");
    var isNow = box.classList.contains("collapsed");
    var btn = head.querySelector(".min-btn");
    if (btn) {
        btn.textContent = isNow ? "▢" : "–";
        btn.title = isNow ? "Expand" : "Collapse";
    }
    if (body) {
        body.style.display = isNow ? "none" : "";
    }
}

/* Collapse buttons for the right-hand sidebar panels. */
document.addEventListener("DOMContentLoaded", function () {
    document.querySelectorAll(".right-panel .panel-head").forEach(function (head) {
        head.addEventListener("click", function (e) {
            if (e.target.closest(".min-btn")) { e.stopPropagation(); }
            togglePanel(head);
        });
    });
});

/* ---- Notes: small persistent notes attached to the work ---- */
(function () {
    "use strict";

    var APP = window.APP;
    if (!APP) { return; }

    function escText(s) {
        var d = document.createElement("div");
        d.textContent = s;
        return d.innerHTML;
    }

    function renderNotes(notes) {
        var box = document.getElementById("notes-list");
        if (!box) { return; }
        box.innerHTML = "";
        if (!notes || !notes.length) {
            box.innerHTML = "<p class='hint'>No notes yet.</p>";
            return;
        }
        notes.forEach(function (n) {
            var row = document.createElement("div");
            row.className = "chat-msg";
            row.innerHTML =
                "<div class='chat-who'>" + escText(n.username || "?") +
                " <span class='note-time'>" + escText(n.created_at || "") + "</span></div>" +
                "<div class='chat-text'>" + escText(n.body) + "</div>";
            box.appendChild(row);
        });
        box.scrollTop = box.scrollHeight;
    }

    document.addEventListener("DOMContentLoaded", function () {
        renderNotes(APP.notes || []);
        var form = document.getElementById("note-form");
        if (!form) { return; }
        form.addEventListener("submit", function (e) {
            e.preventDefault();
            var input = document.getElementById("note-input");
            var body = input.value.trim();
            if (!body) { return; }
            fetch("/api/note", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ room_code: APP.roomCode, body: body })
            })
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (!d.ok) { toast(d.error || "Could not add note"); return; }
                APP.notes = (APP.notes || []).concat([d.note]);
                renderNotes(APP.notes);
                input.value = "";
            })
            .catch(function () { toast("Could not add note"); });
        });
    });

    /* A teammate's note arrives live. */
    if (window.SOCKET) {
        window.SOCKET.on("note_new", function (n) {
            APP.notes = (APP.notes || []).concat([n]);
            renderNotes(APP.notes);
        });
    }

    window.NOTES = { render: renderNotes };
})();

/* ---- Activity log view (bottom panel tab) ---- */
(function () {
    "use strict";

    var APP = window.APP;
    if (!APP) { return; }

    var ACTION_LABEL = {
        work_created: "created the work",
        joined: "joined the work",
        share_opened: "opened a share link",
        share_created: "created a share link",
        share_revoked: "revoked a share link",
        version_saved: "saved a version",
        version_restored: "restored a version",
        code_run: "ran the code",
        analyzed: "ran AI analysis",
        note_added: "added a note",
        file_created: "created a file",
        file_renamed: "renamed a file",
        file_deleted: "deleted a file"
    };

    function escText(s) {
        var d = document.createElement("div");
        d.textContent = s;
        return d.innerHTML;
    }

    function renderActivity(items) {
        var box = document.getElementById("log-output");
        if (!box) { return; }
        APP.activity = items || [];
        if (!APP.activity.length) {
            box.innerHTML = "<p class='hint'>No activity recorded yet.</p>";
            return;
        }
        box.innerHTML = "<div class='log-list'></div>";
        var list = box.querySelector(".log-list");
        APP.activity.forEach(function (a) {
            var row = document.createElement("div");
            row.className = "log-row";
            row.innerHTML =
                "<span class='log-when'>" + escText(a.created_at || "") + "</span>" +
                "<span class='log-who'>" + escText(a.username || "system") + "</span>" +
                "<span class='log-what'>" +
                escText(ACTION_LABEL[a.action] || a.action) +
                (a.detail ? " — " + escText(a.detail) : "") + "</span>";
            list.appendChild(row);
        });
    }

    document.addEventListener("DOMContentLoaded", function () {
        renderActivity(APP.activity || []);
    });

    if (window.SOCKET) {
        window.SOCKET.on("activity", function (a) {
            APP.activity = [a].concat(APP.activity || []);
            renderActivity(APP.activity);
        });
    }

    window.ACTIVITY = { render: renderActivity };
})();