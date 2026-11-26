/* share.js - per-work sharing UI.
 *
 * Each work owns its own set of share links. A link grants either
 * "view" (read-only) or "edit" (full collaboration) access, can be
 * labelled, and can be revoked. Every creation/revoke is logged.
 */

(function () {
    "use strict";

    var APP = window.APP;
    var socket = window.SOCKET;

    /* ---------- helpers ---------- */
    function esc(s) {
        var d = document.createElement("div");
        d.textContent = (s === null || s === undefined) ? "" : String(s);
        return d.innerHTML;
    }

    function shareUrl(share) {
        return window.location.origin + "/s/" + share.token;
    }

    function copy(text) {
        if (navigator.clipboard && window.isSecureContext) {
            return navigator.clipboard.writeText(text).catch(function () {
                return legacyCopy(text);
            });
        }
        return legacyCopy(text);
    }

    function legacyCopy(text) {
        return new Promise(function (resolve) {
            var ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.select();
            try { document.execCommand("copy"); } catch (e) { /* noop */ }
            document.body.removeChild(ta);
            resolve();
        });
    }

    /* ---------- render the list of links ---------- */
    function renderShares(shares) {
        APP.shares = shares || [];
        var box = document.getElementById("shares-list");
        if (!box) { return; }
        box.innerHTML = "";

        if (!APP.shares.length) {
            box.innerHTML = "<p class='hint'>No share links yet. Create one above.</p>";
            return;
        }

        APP.shares.forEach(function (s) {
            var row = document.createElement("div");
            row.className = "share-row" + (s.revoked ? " revoked" : "");

            var url = shareUrl(s);
            row.innerHTML =
                "<div class='share-main'>" +
                "  <span class='pill pill-" + esc(s.permission) + "'>" +
                (s.permission === "edit" ? "Can edit" : "Can view") + "</span>" +
                (s.label ? "<span class='share-label'>" + esc(s.label) + "</span>" : "") +
                "  <code class='share-url'>" + esc(url) + "</code>" +
                "</div>" +
                "<div class='share-meta'>" +
                "  by " + esc(s.created_by_name || "?") + " · " + esc(s.created_at || "") +
                "  · opened <b>" + (s.access_count || 0) + "</b> time(s)" +
                (s.last_accessed_at ? " · last " + esc(s.last_accessed_at) : "") +
                (s.revoked ? " · <span class='danger-text'>REVOKED</span>" : "") +
                "</div>" +
                "<div class='share-actions'>" +
                "  <button class='btn btn-xs btn-outline act-copy'>Copy</button>" +
                "  <button class='btn btn-xs btn-outline act-open'>Open</button>" +
                (s.revoked ? "" : "  <button class='btn btn-xs btn-danger act-revoke'>Revoke</button>") +
                "</div>";

            row.querySelector(".act-copy").addEventListener("click", function () {
                copy(url).then(function () { toast("Share link copied"); });
            });
            row.querySelector(".act-open").addEventListener("click", function () {
                window.open(url, "_blank");
            });
            var revokeBtn = row.querySelector(".act-revoke");
            if (revokeBtn) {
                revokeBtn.addEventListener("click", function () {
                    if (!confirm("Revoke this link? Anyone holding it will lose access.")) { return; }
                    fetch("/api/share/" + s.id + "/revoke", { method: "POST" })
                        .then(function (r) { return r.json(); })
                        .then(function (d) {
                            if (d.ok) {
                                renderShares(d.shares);
                                toast("Link revoked");
                            } else {
                                toast(d.error || "Could not revoke");
                            }
                        })
                        .catch(function () { toast("Revoke failed"); });
                });
            }
            box.appendChild(row);
        });
    }

    /* ---------- create a new link ---------- */
    function createShare() {
        if (APP.readOnly) {
            toast("View-only access cannot create links");
            return;
        }
        var permission = document.getElementById("share-permission").value;
        var label = document.getElementById("share-label").value.trim();
        fetch("/api/room/" + APP.roomCode + "/shares", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ permission: permission, label: label })
        })
        .then(function (r) { return r.json(); })
        .then(function (d) {
            if (!d.ok) {
                toast(d.error || "Could not create link");
                return;
            }
            document.getElementById("share-label").value = "";
            loadShares();
            var url = shareUrl(d.share);
            copy(url).then(function () {
                toast("Link created and copied");
            });
            showResult(url, d.share);
        })
        .catch(function () { toast("Could not create link"); });
    }

    function showResult(url, share) {
        var box = document.getElementById("share-result");
        if (!box) { return; }
        box.innerHTML =
            "<div class='share-created'>" +
            "  <strong>Link ready</strong> — send this to your friend:" +
            "  <code>" + esc(url) + "</code>" +
            "  <span class='hint'>They get " +
            (share.permission === "edit" ? "full edit access" : "view-only access") +
            ", and the open is recorded in the log.</span>" +
            "</div>";
    }

    function loadShares() {
        fetch("/api/room/" + APP.roomCode + "/shares")
        .then(function (r) { return r.json(); })
        .then(function (d) { renderShares(d.shares); })
        .catch(function () { /* keep whatever we already rendered */ });
    }

    /* ---------- wire up ---------- */
    document.addEventListener("DOMContentLoaded", function () {
        var openBtn = document.getElementById("share-btn");
        if (openBtn) {
            openBtn.addEventListener("click", function () {
                document.getElementById("share-modal").style.display = "flex";
                renderShares(APP.shares);
            });
        }
        var createBtn = document.getElementById("share-create-btn");
        if (createBtn) {
            createBtn.addEventListener("click", createShare);
            createBtn.disabled = !!APP.readOnly;
        }

        document.querySelectorAll("[data-close]").forEach(function (b) {
            b.addEventListener("click", function () {
                document.getElementById(b.getAttribute("data-close")).style.display = "none";
            });
        });
        document.querySelectorAll(".modal").forEach(function (m) {
            m.addEventListener("click", function (e) {
                if (e.target === m) { m.style.display = "none"; }
            });
        });
    });

    /* The owner sees share activity arrive live. */
    if (socket) {
        socket.on("share_update", function (d) {
            if (d && d.shares) { renderShares(d.shares); }
        });
    }

    window.SHARING = {
        render: renderShares,
        load: loadShares,
        create: createShare,
        urlFor: shareUrl
    };
})();
