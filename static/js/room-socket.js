/* room-socket.js - lightweight Socket.IO bootstrap for read-only pages.
 *
 * The editor has collaboration.js, which does much more (code sync, cursors,
 * member list). Pages such as the Work Log only need a live connection so
 * share.js, history.js and enhance.js can listen for their events.
 */

(function () {
    "use strict";

    var APP = window.APP || {};
    if (!APP.roomCode || typeof window.io !== "function") { return; }
    if (window.SOCKET) { return; }

    var socket;
    try {
        // WebSocket first - see collaboration.js for why polling is last.
        socket = window.io({ transports: ["websocket", "polling"] });
    } catch (e) {
        console.error("Socket.IO client missing", e);
        return;
    }
    window.SOCKET = socket;

    socket.on("connect", function () {
        socket.emit("room_join", { code: APP.roomCode });
    });

    socket.on("room_error", function (data) {
        if (window.toast && data && data.msg) { window.toast(data.msg); }
    });

    socket.on("connect_error", function () {
        if (window.toast) { window.toast("Live updates unavailable - reconnecting"); }
    });
})();
