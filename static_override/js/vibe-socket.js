/* VibeSpace Django - Socket.IO replacement backed by the /rt/poll and /rt/emit
   HTTP endpoints. Loaded after socket.io.min.js so every existing app script can
   keep calling window.io() unchanged. */
(function () {
    "use strict";

    var ACTIVE_DELAY = 1200;
    var HIDDEN_DELAY = 5000;
    var warningShown = false;

    function warnOnce() {
        if (warningShown) { return; }
        warningShown = true;
        if (window.console && window.console.warn) {
            window.console.warn("[vibe-socket] realtime transport unavailable - retrying");
        }
    }

    function currentRoom() {
        try {
            if (window.APP && window.APP.roomCode) { return String(window.APP.roomCode); }
        } catch (e) { return ""; }
        var match = window.location.pathname.match(/\/room\/([A-Za-z0-9_-]+)/);
        return match ? match[1] : "";
    }

    function newId() {
        return "vs-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
    }

    function VibeSocket() {
        var self = this;

        this.connected = true;
        this.id = newId();
        this._handlers = {};
        this._cursor = -1;
        this._polling = false;
        this._timer = null;
        this._stopped = false;
        this._room = currentRoom();

        this.on = function (event, fn) {
            if (!this._handlers[event]) { this._handlers[event] = []; }
            this._handlers[event].push(fn);
            return this;
        };

        this._fire = function (event, data) {
            var list = (this._handlers[event] || []).slice();
            for (var i = 0; i < list.length; i++) {
                try { list[i](data); } catch (e) {}
            }
        };

        this.emit = function (event, payload) {
            var body = { event: event };
            var data = payload || {};
            for (var key in data) {
                if (Object.prototype.hasOwnProperty.call(data, key)) { body[key] = data[key]; }
            }
            body.sid = self.id;
            try {
                fetch("/rt/emit", {
                    method: "POST",
                    credentials: "same-origin",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(body)
                }).catch(warnOnce);
            } catch (e) {
                warnOnce();
            }
            return this;
        };

        this.disconnect = function () {
            self._stopped = true;
            if (self._timer) { clearTimeout(self._timer); self._timer = null; }
            self._polling = false;
            if (self.connected) {
                self.connected = false;
                self._fire("disconnect", {});
            }
        };

        function delay() {
            return document.hidden ? HIDDEN_DELAY : ACTIVE_DELAY;
        }

        function schedule() {
            if (self._stopped || self._timer) { return; }
            self._timer = setTimeout(function () {
                self._timer = null;
                poll();
            }, delay());
        }

        function poll() {
            if (self._stopped || self._polling) { schedule(); return; }
            self._polling = true;
            var url = "/rt/poll?code=" + encodeURIComponent(self._room) +
                "&since=" + encodeURIComponent(String(self._cursor)) +
                "&sid=" + encodeURIComponent(self.id);
            fetch(url, { credentials: "same-origin", cache: "no-store" })
                .then(function (response) {
                    if (!response.ok) { throw new Error("poll failed"); }
                    return response.json();
                })
                .then(function (result) {
                    self._polling = false;
                    if (self._stopped) { return; }
                    if (!self.connected) {
                        self.connected = true;
                        self._fire("connect", {});
                    }
                    if (result.snapshot) { self._cursor = result.cursor; self._fire("room_joined", result.snapshot); }
                    var events = (result && result.events) || [];
                    for (var i = 0; i < events.length; i++) {
                        var item = events[i];
                        if (!item) { continue; }
                        if (typeof item.id === "number" && item.id > self._cursor) { self._cursor = item.id; }
                        if (item.data && item.data.sid === self.id) { continue; }
                        self._fire(item.event, item.data);
                    }
                    if (result && typeof result.cursor === "number" && result.cursor > self._cursor) {
                        self._cursor = result.cursor;
                    }
                    schedule();
                })
                .catch(function () {
                    self._polling = false;
                    if (self._stopped) { return; }
                    if (self.connected) {
                        self.connected = false;
                        self._fire("disconnect", {});
                    }
                    warnOnce();
                    schedule();
                });
        }

        this._fire("connect", {});
        if (!this._handlers.connect || !this._handlers.connect.length) {
            setTimeout(function () {
                if (!self._stopped) { self._fire("connect", {}); }
            }, 0);
        }
        this.emit("room_join", { code: self._room });
        poll();
    }

    window.io = function () { return new VibeSocket(); };
    window.io.connect = window.io;
})();
