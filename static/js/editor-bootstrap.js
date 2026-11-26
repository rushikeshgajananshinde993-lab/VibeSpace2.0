/* editor-bootstrap.js — reads server-provided data from <body data-*>
   attributes so templates contain no inline JavaScript. */
(function () {
    "use strict";

    var d = document.body.dataset;
    function parse(key, fallback) {
        try { return d[key] ? JSON.parse(d[key]) : fallback; }
        catch (e) { return fallback; }
    }

    window.APP = {
        roomCode: d.roomCode || "",
        roomId: parse("roomId", 0),
        roomName: d.roomName || "",
        user: parse("user", {}),
        access: d.access || "view",
        readOnly: parse("readOnly", true),
        language: d.language || "python",
        versions: parse("versions", []),
        shares: parse("shares", []),
        activity: parse("activity", []),
        notes: parse("notes", []),
        files: parse("files", []),
        activePath: parse("activePath", null)
    };
    window.ROOM_ID = window.APP.roomId;
})();
