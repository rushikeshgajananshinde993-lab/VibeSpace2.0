/* history.js — activity filters, version restore and share creation for the
   work log page. Kept separate from the template (no inline JavaScript). */
(function () {
    "use strict";

    /* Bootstrap app data from the <body> data-* attributes (no inline JS). */
    function bootstrap() {
        var d = document.body.dataset;
        function parse(key, fallback) {
            try { return d[key] ? JSON.parse(d[key]) : fallback; }
            catch (e) { return fallback; }
        }
        window.APP = {
            roomCode: d.roomCode || "",
            roomId: parse("roomId", 0),
            user: parse("user", {}),
            access: d.access || "view",
            readOnly: parse("readOnly", true),
            shares: parse("shares", []),
            activity: parse("activity", [])
        };
    }
    bootstrap();

    function toast(msg) {
        var el = document.getElementById("toast");
        if (!el) { return; }
        el.textContent = msg;
        el.classList.add("show");
        if (toast._t) { clearTimeout(toast._t); }
        toast._t = setTimeout(function () { el.classList.remove("show"); }, 2400);
    }
    window.toast = toast;

    var GROUPS = {
        share: ["share_created", "share_revoked", "share_opened"],
        code: ["version_saved", "version_restored", "code_run", "analyzed",
               "note_added", "file_created", "file_renamed", "file_deleted",
               "form_submitted"],
        people: ["work_created", "joined"]
    };
    var LABEL = {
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
        form_submitted: "submitted a form",
        file_created: "created a file",
        file_renamed: "renamed a file",
        file_deleted: "deleted a file"
    };

    function esc(value) {
        var node = document.createElement("div");
        node.textContent = value == null ? "" : String(value);
        return node.innerHTML;
    }

    function draw(filter) {
        var tb = document.querySelector("#log-table tbody");
        if (!tb) { return; }
        tb.innerHTML = "";
        var rows = ((window.APP && window.APP.activity) || []).filter(function (a) {
            return filter === "all" || (GROUPS[filter] || []).indexOf(a.action) !== -1;
        });
        if (!rows.length) {
            tb.innerHTML = '<tr><td colspan="3" style="color:var(--muted);">Nothing in this category.</td></tr>';
            return;
        }
        rows.forEach(function (a) {
            var tr = document.createElement("tr");
            tr.innerHTML =
                '<td class="mono">' + esc(a.created_at) + '</td>' +
                '<td><span style="display:inline-flex;align-items:center;gap:8px;">' +
                    '<span class="avatar avatar-sm" data-avatar="' + esc(a.username || 'system') + '"></span>' +
                    esc(a.username || 'system') + '</span></td>' +
                '<td>' + esc(LABEL[a.action] || a.action) +
                    (a.detail ? ' <span style="color:var(--muted)">— ' + esc(a.detail) + '</span>' : '') +
                '</td>';
            tb.appendChild(tr);
        });
        if (window.vsAvatar) {
            window.vsAvatar && document.querySelectorAll("#log-table [data-avatar]").forEach(function (el) {
                var info = window.vsAvatar(el.getAttribute("data-avatar"));
                el.textContent = info.initials;
                el.style.background = info.color;
            });
        }
    }

    document.addEventListener("DOMContentLoaded", function () {
        draw("all");

        document.querySelectorAll("#log-filters button").forEach(function (button) {
            button.addEventListener("click", function () {
                document.querySelectorAll("#log-filters button").forEach(function (other) {
                    other.classList.remove("active");
                });
                button.classList.add("active");
                draw(button.getAttribute("data-f"));
            });
        });

        document.querySelectorAll("[data-ver]").forEach(function (button) {
            button.addEventListener("click", function () {
                if (!confirm("Restore this version?\n\nYour current files will be replaced by the snapshot.")) { return; }
                fetch("/api/version/restore", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ version_id: parseInt(button.getAttribute("data-ver"), 10) })
                })
                .then(function (r) { return r.json(); })
                .then(function (data) {
                    if (!data.ok) { toast(data.error || "Restore failed"); return; }
                    toast("Version restored — opening the editor…");
                    setTimeout(function () { window.location.href = "/room/" + window.APP.roomCode; }, 450);
                })
                .catch(function () { toast("Restore failed"); });
            });
        });

        var create = document.getElementById("share-create-btn");
        if (create) {
            create.addEventListener("click", function () {
                var perm = document.getElementById("share-permission").value;
                var label = document.getElementById("share-label").value.trim();
                fetch("/api/room/" + window.APP.roomCode + "/shares", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ permission: perm, label: label })
                })
                .then(function (r) { return r.json(); })
                .then(function (data) {
                    if (!data.ok) { toast(data.error || "Could not create link"); return; }
                    document.getElementById("share-label").value = "";
                    if (window.SHARING) { window.SHARING.load(); }
                    toast("Share link created");
                })
                .catch(function () { toast("Could not create link"); });
            });
        }

        if (window.SHARING && window.APP) { window.SHARING.render(window.APP.shares); }
    });
})();
