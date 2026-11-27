/* chat.js - three minimizable chat panels (general + code + media).
 *
 * All messages go through Socket.IO: "chat_message" event. Media photos
 * are sent as data-URL images (base64) and stored in SQLite.
 */

(function () {
    "use strict";

    var APP = window.APP;
    var socket = window.SOCKET;

    if (!socket) { return; }

    var TYPE_TO_CONTAINER = {
        general: "chat-general",
        code: "chat-code",
        media: "chat-media"
    };

    function escText(s) {
        var d = document.createElement("div");
        d.textContent = s;
        return d.innerHTML;
    }

    window.sendChat = function (type, formOrContent) {
        if (typeof formOrContent === "string") {
            var content = formOrContent;
            if (type === "media_text") { type = "media"; }
            if (!content.trim()) { return; }
            socket.emit("chat_message", {
                code: APP.roomCode,
                type: type,
                content: content
            });
            return;
        }
        var input = formOrContent.querySelector("input");
        var content = input.value.trim();
        if (!content) { return; }
        socket.emit("chat_message", {
            code: APP.roomCode,
            type: type,
            content: content
        });
        input.value = "";
    };


    function openChatImage(src) {
        var viewer = document.createElement("dialog");
        viewer.className = "chat-image-viewer";

        var photo = document.createElement("img");
        photo.src = src;
        photo.alt = "Shared photo";

        var close = document.createElement("button");
        close.className = "viewer-close";
        close.textContent = "Close";
        close.onclick = function () {
            viewer.close();
        };

        var download = document.createElement("a");
        download.className = "viewer-download";
        download.href = src;
        var match = /^data:image\/([a-z0-9]+)/i.exec(src);
        var ext = match ? match[1] : "png";
        download.download = "VibeSpace-Photo." + ext;
        download.textContent = "Download";

        viewer.appendChild(photo);
        viewer.appendChild(close);
        viewer.appendChild(download);

        viewer.addEventListener("click", function(e) {
            if (e.target === viewer) viewer.close();
        });

        viewer.addEventListener("close", function() {
            viewer.remove();
        });

        document.body.appendChild(viewer);
        viewer.showModal();
    }

    function drawMessage(msg, box) {
        var row = document.createElement("div");
        row.className = "chat-msg";
        var who = document.createElement("div");
        who.className = "chat-who";
        who.textContent = msg.username || "Guest";

        if (msg.message_type === "media" && /^data:image/.test(msg.content)) {
            var img = document.createElement("img");
            img.className = "chat-img";
            img.src = msg.content;
            img.alt = "Shared image";
            row.appendChild(who);

            var button = document.createElement("button");
            button.type = "button";
            button.className = "chat-image-button";
            button.title = "Click to open photo";
            button.setAttribute("aria-label", "Open shared photo");
            button.onclick = function () {
                openChatImage(img.src);
            };
            button.appendChild(img);
            row.appendChild(button);

        } else {
            var txt = document.createElement("div");
            txt.className = "chat-text";
            txt.textContent = msg.content;
            row.appendChild(who);
            row.appendChild(txt);
        }
        addDeleteMenu(row, msg);
        box.appendChild(row);
    }

    function csrfToken() {
        var m = document.cookie.match(/(?:^|; )csrftoken=([^;]+)/);
        return m ? decodeURIComponent(m[1]) : "";
    }
    function deleteMessage(msg, scope) {
        if (!confirm(scope === "everyone" ? "Delete this message for everyone?" : "Delete this message for you only?")) return;
        fetch("/api/chat/delete", {method:"POST", credentials:"same-origin", headers:{"Content-Type":"application/json","X-CSRFToken":csrfToken()}, body:JSON.stringify({room_code:APP.roomCode, id:msg.id, scope:scope})})
        .then(function(r){return r.json().then(function(d){if(!r.ok || !d.ok) throw new Error(d.error || "Delete failed");});})
        .then(function(){loadHistory();}).catch(function(e){toast(e.message || "Delete failed");});
    }
    function addDeleteMenu(row,msg) {
        var menu=document.createElement("details"); menu.className="chat-delete-menu";
        var trigger=document.createElement("summary"); trigger.textContent="⋮"; trigger.title="Message options"; trigger.setAttribute("aria-label","Message options"); menu.appendChild(trigger);
        function option(label,scope){var b=document.createElement("button"); b.type="button"; b.textContent=label; b.onclick=function(){menu.open=false;deleteMessage(msg,scope);}; menu.appendChild(b);}
        option("Delete for me","me");
        if (!msg.deleted_for_all && Number(msg.user_id) === Number(APP.user.id)) option("Delete for everyone","everyone");
        row.appendChild(menu);
    }
    var loading=false, again=false, signature=null;
    function loadHistory() {
        if(loading){again=true;return;} loading=true;
        fetch("/api/room/" + encodeURIComponent(APP.roomCode) + "/messages", {credentials:"same-origin",cache:"no-store"})
        .then(function(r){if(!r.ok) throw new Error("Chat history unavailable");return r.json();})
        .then(function(d){
            var list=d.messages || [], next=JSON.stringify(list);
            if(next===signature)return; signature=next;
            Object.keys(TYPE_TO_CONTAINER).forEach(function(k){
                var box=document.getElementById(TYPE_TO_CONTAINER[k]); if(!box)return;
                var atBottom=box.scrollHeight-box.scrollTop-box.clientHeight<70, oldTop=box.scrollTop;
                box.replaceChildren(); list.filter(function(m){return m.message_type===k;}).forEach(function(m){drawMessage(m,box);});
                box.scrollTop=atBottom?box.scrollHeight:oldTop;
            });
        }).catch(function(){}).finally(function(){loading=false;if(again){again=false;loadHistory();}});
    }
    socket.on("chat_new", loadHistory);
    socket.on("chat_deleted", loadHistory);
    socket.on("room_joined", loadHistory);
    document.addEventListener("DOMContentLoaded", loadHistory);
    setInterval(function(){if(!document.hidden)loadHistory();},8000);

    /* Wire chat forms via data attributes (no inline JS in templates). */
    document.addEventListener("DOMContentLoaded", function () {
        document.querySelectorAll("form[data-chat]").forEach(function (form) {
            form.addEventListener("submit", function (event) {
                event.preventDefault();
                window.sendChat(form.getAttribute("data-chat"), form);
            });
        });
        document.querySelectorAll("[data-media-upload]").forEach(function (button) {
            button.addEventListener("click", function () {
                var input = document.getElementById(button.getAttribute("data-media-upload"));
                if (input) { input.click(); }
            });
        });
    });

    /* Media upload -> data URL -> send as media chat message */
    var upload = document.getElementById("media-upload");
    if (upload) {
        upload.addEventListener("change", function () {
            var file = upload.files && upload.files[0];
            if (!file) { return; }
            if (file.size > 1536 * 1024) {
                toast("Image too large (max 1.5 MB)");
                return;
            }
            var reader = new FileReader();
            reader.onload = function (e) {
                socket.emit("chat_message", {
                    code: APP.roomCode,
                    type: "media",
                    content: e.target.result
                });
                toast("Photo sent");
            };
            reader.readAsDataURL(file);
            upload.value = "";
        });
    }
})();