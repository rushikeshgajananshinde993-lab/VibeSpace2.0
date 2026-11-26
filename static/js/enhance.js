/* ==========================================================================
   VibeSpace — enhancement layer
   Loaded synchronously in <head> on every page. Only the theme is applied
   immediately; everything else waits for DOMContentLoaded. Every feature is
   isolated in its own try/catch so one failure cannot disable the others.
   ========================================================================== */
(function () {
    "use strict";

    var THEME_KEY = "vibespace-theme";
    var FOCUS_KEY = "vibespace-focus";

    /* ------------------------------------------------------------------
       Small utilities
       ------------------------------------------------------------------ */
    function store(key, value) {
        try { localStorage.setItem(key, value); } catch (e) { /* private mode */ }
    }
    function read(key) {
        try { return localStorage.getItem(key); } catch (e) { return null; }
    }
    function app() { return window.APP || null; }
    function byId(id) { return document.getElementById(id); }
    function esc(s) { return String(s == null ? "" : s); }

    function initials(name) {
        var parts = esc(name).trim().split(/\s+/).filter(Boolean);
        if (!parts.length) { return "?"; }
        var a = parts[0].charAt(0);
        var b = parts.length > 1 ? parts[parts.length - 1].charAt(0) : (parts[0].charAt(1) || "");
        return (a + b).toUpperCase();
    }

    function hashColor(name) {
        var h = 0;
        var text = esc(name);
        for (var i = 0; i < text.length; i++) {
            h = (h * 31 + text.charCodeAt(i)) | 0;
        }
        var hue = Math.abs(h) % 360;
        return "linear-gradient(135deg, hsl(" + hue + " 72% 52%), hsl(" + ((hue + 55) % 360) + " 72% 44%))";
    }

    function isTyping(target) {
        if (!target) { return false; }
        var tag = (target.tagName || "").toLowerCase();
        return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable === true;
    }

    /* ------------------------------------------------------------------
       1. Theme — applied immediately to avoid a flash of the wrong theme
       ------------------------------------------------------------------ */
    function currentTheme() {
        return read(THEME_KEY) === "light" ? "light" : "dark";
    }
    function applyTheme(theme) {
        document.documentElement.setAttribute("data-theme", theme);
        var buttons = document.querySelectorAll("[data-theme-toggle]");
        for (var i = 0; i < buttons.length; i++) {
            var b = buttons[i];
            var icon = theme === "light" ? "\u2600" : "\u263E";
            var label = theme === "light" ? "Switch to dark theme" : "Switch to light theme";
            var iconEl = b.querySelector(".theme-icon");
            if (iconEl) { iconEl.textContent = icon; } else if (!b.querySelector("svg")) { b.textContent = icon; }
            b.setAttribute("aria-label", label);
            b.setAttribute("title", label);
        }
        try {
            document.dispatchEvent(new CustomEvent("vibe:theme-changed", { detail: { theme: theme } }));
        } catch (e) { /* old browser */ }
    }
    applyTheme(currentTheme());

    function initTheme() {
        document.addEventListener("click", function (e) {
            var btn = e.target.closest ? e.target.closest("[data-theme-toggle]") : null;
            if (!btn) { return; }
            e.preventDefault();
            var next = currentTheme() === "dark" ? "light" : "dark";
            store(THEME_KEY, next);
            applyTheme(next);
        });
    }

    /* ------------------------------------------------------------------
       2. Scroll reveals
       ------------------------------------------------------------------ */
    function initReveals() {
        var items = document.querySelectorAll(".reveal");
        if (!items.length) { return; }
        if (!("IntersectionObserver" in window)) {
            for (var i = 0; i < items.length; i++) { items[i].classList.add("in"); }
            return;
        }
        var observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add("in");
                    observer.unobserve(entry.target);
                }
            });
        }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
        for (var j = 0; j < items.length; j++) { observer.observe(items[j]); }
    }

    /* ------------------------------------------------------------------
       3. Toast helper (does not replace the legacy global toast())
       ------------------------------------------------------------------ */
    function vsToast(message, type) {
        var el = byId("toast");
        if (!el) { return; }
        el.textContent = esc(message);
        el.setAttribute("data-type", type || "info");
        el.classList.add("show");
        if (vsToast._t) { clearTimeout(vsToast._t); }
        vsToast._t = setTimeout(function () { el.classList.remove("show"); }, 2400);
    }
    window.vsToast = vsToast;

    /* ------------------------------------------------------------------
       Shared modal builder
       ------------------------------------------------------------------ */
    function modal(className, title, hint) {
        var overlay = document.createElement("div");
        overlay.className = className;
        var box = document.createElement("div");
        box.className = className.replace("-modal", "-box");
        var head = document.createElement("div");
        head.className = "vs-modal-head";
        var heading = document.createElement("span");
        heading.className = "vs-modal-title";
        heading.textContent = title;
        var close = document.createElement("button");
        close.className = "vs-close";
        close.type = "button";
        close.setAttribute("aria-label", "Close");
        close.textContent = "\u00D7";
        head.appendChild(heading);
        head.appendChild(close);
        box.appendChild(head);

        overlay.addEventListener("mousedown", function (e) {
            if (e.target === overlay) { closeModal(overlay); }
        });
        close.addEventListener("click", function () { closeModal(overlay); });
        overlay.appendChild(box);
        return { overlay: overlay, box: box, head: head };
    }

    function closeModal(node) {
        if (node && node.parentNode) { node.parentNode.removeChild(node); }
        syncFocusExit();
    }
    function anyModalOpen() {
        return document.querySelector(".cmd-palette, .shortcuts-modal, .search-modal") !== null;
    }

    /* ------------------------------------------------------------------
       4. Command palette (Ctrl/Cmd + K)
       ------------------------------------------------------------------ */
    function buildActions() {
        var A = app();
        var actions = [
            { icon: "\u2302", label: "Go to Home", hint: "page", run: function () { location.href = "/"; } },
            { icon: "\u25A1", label: "Go to Dashboard", hint: "page", run: function () { location.href = "/dashboard"; } },
            { icon: "\u263E", label: "Toggle light / dark theme", hint: "theme", run: function () {
                var next = currentTheme() === "dark" ? "light" : "dark";
                store(THEME_KEY, next); applyTheme(next);
            } },
            { icon: "\u26CF", label: "Toggle focus mode", hint: "view", run: toggleFocus },
            { icon: "\u2328", label: "Keyboard shortcuts", hint: "help", run: openShortcuts }
        ];
        if (document.querySelector('a[href="/admin"]')) {
            actions.push({ icon: "\u2699", label: "Open Admin dashboard", hint: "admin",
                run: function () { location.href = "/admin"; } });
        }
        if (A && A.roomCode) {
            actions.push({ icon: "\u25B6", label: "Run code", hint: "Ctrl+Enter", actionId: "run-btn" });
            actions.push({ icon: "\u2728", label: "AI Code Watch scan", hint: "analysis", actionId: "analyze-btn" });
            actions.push({ icon: "\u2193", label: "Save version snapshot", hint: "Ctrl+S", actionId: "save-version-btn" });
            actions.push({ icon: "\u21C4", label: "Share this room", hint: "collab", actionId: "share-btn" });
            actions.push({ icon: "\u2398", label: "Search all files", hint: "Ctrl+Shift+F", run: function () {
                if (window.VS_SEARCH) { window.VS_SEARCH.open(); }
            } });
            actions.push({ icon: "\u00A9", label: "Copy invite link", hint: "clipboard", run: function () {
                copyText(location.origin + "/join/" + A.roomCode);
            } });
            actions.push({ icon: "\u2630", label: "Toggle file explorer", hint: "Ctrl+B", actionId: "explorer-toggle" });
        }
        return actions;
    }

    function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
                vsToast("Copied to clipboard", "success");
            }, function () { legacyCopy(text); });
        } else { legacyCopy(text); }
    }
    function legacyCopy(text) {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); vsToast("Copied to clipboard", "success"); }
        catch (e) { vsToast("Could not copy", "error"); }
        document.body.removeChild(ta);
    }
    window.vsCopy = copyText;

    function openCommands() {
        if (document.querySelector(".cmd-palette")) { return; }
        var ui = modal("cmd-palette", "Command palette", "Type to filter");
        var input = document.createElement("input");
        input.className = "cmd-input";
        input.type = "text";
        input.placeholder = "Type a command\u2026";
        input.setAttribute("autocomplete", "off");
        input.setAttribute("spellcheck", "false");
        var list = document.createElement("div");
        list.className = "cmd-list";
        var foot = document.createElement("div");
        foot.className = "vs-modal-foot";
        foot.innerHTML = '<span><span class="kbd">\u2191</span> <span class="kbd">\u2193</span> navigate</span>' +
                         '<span><span class="kbd">Enter</span> run</span>' +
                         '<span><span class="kbd">Esc</span> close</span>';
        ui.box.appendChild(input);
        ui.box.appendChild(list);
        ui.box.appendChild(foot);
        document.body.appendChild(ui.overlay);

        var actions = buildActions();
        var filtered = actions.slice();
        var selected = 0;

        function render() {
            list.innerHTML = "";
            if (!filtered.length) {
                var empty = document.createElement("div");
                empty.className = "cmd-empty";
                empty.textContent = "No matching commands";
                list.appendChild(empty);
                return;
            }
            filtered.forEach(function (action, index) {
                var item = document.createElement("button");
                item.type = "button";
                item.className = "cmd-item" + (index === selected ? " active" : "");
                var icon = document.createElement("span");
                icon.className = "cmd-icon";
                icon.textContent = action.icon || "\u25B8";
                var text = document.createElement("span");
                text.className = "cmd-text";
                var title = document.createElement("strong");
                title.textContent = action.label;
                var sub = document.createElement("small");
                sub.textContent = action.hint || "";
                text.appendChild(title);
                text.appendChild(sub);
                var hint = document.createElement("span");
                hint.className = "cmd-hint";
                hint.textContent = "\u21B5";
                item.appendChild(icon);
                item.appendChild(text);
                item.appendChild(hint);
                item.addEventListener("mouseenter", function () {
                    selected = index;
                    var nodes = list.querySelectorAll(".cmd-item");
                    for (var k = 0; k < nodes.length; k++) { nodes[k].classList.toggle("active", k === selected); }
                });
                item.addEventListener("click", function () { run(index); });
                list.appendChild(item);
            });
        }

        function run(index) {
            var action = filtered[index];
            if (!action) { return; }
            closeModal(ui.overlay);
            if (action.run) { action.run(); return; }
            if (action.actionId) {
                var target = byId(action.actionId);
                if (target) { target.click(); }
                else { vsToast("This action is not available here", "error"); }
            }
        }

        input.addEventListener("input", function () {
            var q = this.value.trim().toLowerCase();
            filtered = actions.filter(function (a) {
                return !q || (a.label + " " + (a.hint || "")).toLowerCase().indexOf(q) !== -1;
            });
            selected = 0;
            render();
        });
        input.addEventListener("keydown", function (e) {
            if (e.key === "ArrowDown") {
                e.preventDefault();
                if (filtered.length) { selected = (selected + 1) % filtered.length; render(); }
            } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (filtered.length) { selected = (selected - 1 + filtered.length) % filtered.length; render(); }
            } else if (e.key === "Enter") {
                e.preventDefault();
                run(selected);
            }
        });
        render();
        input.focus();
    }

    /* ------------------------------------------------------------------
       5. Keyboard shortcuts modal
       ------------------------------------------------------------------ */
    function openShortcuts() {
        if (document.querySelector(".shortcuts-modal")) { return; }
        var ui = modal("shortcuts-modal", "Keyboard shortcuts", "help");
        var grid = document.createElement("div");
        grid.className = "shortcut-grid";
        var rows = [
            ["Command palette", ["Ctrl", "K"]],
            ["Search all files", ["Ctrl", "Shift", "F"]],
            ["Run code", ["Ctrl", "Enter"]],
            ["Save version", ["Ctrl", "S"]],
            ["Toggle explorer", ["Ctrl", "B"]],
            ["Quick open file", ["Ctrl", "P"]],
            ["This help", ["?"]],
            ["Close dialog", ["Esc"]]
        ];
        rows.forEach(function (row) {
            var line = document.createElement("div");
            line.className = "shortcut-row";
            var label = document.createElement("span");
            label.textContent = row[0];
            var keys = document.createElement("span");
            keys.className = "keys";
            row[1].forEach(function (key) {
                var kbd = document.createElement("span");
                kbd.className = "kbd";
                kbd.textContent = key;
                keys.appendChild(kbd);
            });
            line.appendChild(label);
            line.appendChild(keys);
            grid.appendChild(line);
        });
        ui.box.appendChild(grid);
        document.body.appendChild(ui.overlay);
    }

    /* ------------------------------------------------------------------
       6. Focus mode
       ------------------------------------------------------------------ */
    function syncFocusExit() {
        var on = document.body.classList.contains("focus-mode");
        var existing = document.querySelector(".focus-exit");
        if (on && !existing) {
            var btn = document.createElement("button");
            btn.className = "focus-exit";
            btn.type = "button";
            btn.setAttribute("data-focus-toggle", "1");
            btn.textContent = "\u2715 Exit focus mode";
            document.body.appendChild(btn);
        } else if (!on && existing) {
            existing.parentNode.removeChild(existing);
        }
    }
    function toggleFocus() {
        var on = document.body.classList.toggle("focus-mode");
        store(FOCUS_KEY, on ? "1" : "0");
        syncFocusExit();
        vsToast(on ? "Focus mode on" : "Focus mode off", "info");
    }
    function initFocus() {
        if (read(FOCUS_KEY) === "1") { document.body.classList.add("focus-mode"); }
        syncFocusExit();
        document.addEventListener("click", function (e) {
            if (e.target.closest && e.target.closest("[data-focus-toggle]")) { toggleFocus(); }
        });
    }

    /* ------------------------------------------------------------------
       7. File search across the room
       ------------------------------------------------------------------ */
    function highlight(container, text, query) {
        if (!query) { container.textContent = text; return; }
        var lower = text.toLowerCase();
        var needle = query.toLowerCase();
        var at = 0, found;
        while ((found = lower.indexOf(needle, at)) !== -1) {
            if (found > at) { container.appendChild(document.createTextNode(text.slice(at, found))); }
            var mark = document.createElement("mark");
            mark.className = "search-mark";
            mark.textContent = text.slice(found, found + needle.length);
            container.appendChild(mark);
            at = found + needle.length;
        }
        if (at < text.length) { container.appendChild(document.createTextNode(text.slice(at))); }
    }

    function openSearch() {
        var A = app();
        if (!A || !A.roomCode) { vsToast("Open a room to search files", "error"); return; }
        if (document.querySelector(".search-modal")) { return; }
        var ui = modal("search-modal", "Search files in this room", "Ctrl+Shift+F");
        var input = document.createElement("input");
        input.className = "search-input";
        input.type = "text";
        input.placeholder = "Search text inside every file\u2026";
        input.setAttribute("autocomplete", "off");
        var results = document.createElement("div");
        results.className = "search-results";
        var foot = document.createElement("div");
        foot.className = "vs-modal-foot";
        foot.innerHTML = '<span>Results update as you type</span><span><span class="kbd">Esc</span> close</span>';
        ui.box.appendChild(input);
        ui.box.appendChild(results);
        ui.box.appendChild(foot);
        document.body.appendChild(ui.overlay);

        var timer = null;
        var lastQuery = "";

        function showEmpty(text) {
            results.innerHTML = "";
            var e = document.createElement("div");
            e.className = "cmd-empty";
            e.textContent = text;
            results.appendChild(e);
        }
        showEmpty("Type at least one character to search.");

        function renderMatches(matches, query) {
            results.innerHTML = "";
            if (!matches.length) { showEmpty("No matches found."); return; }
            matches.forEach(function (m) {
                var item = document.createElement("button");
                item.type = "button";
                item.className = "search-result";
                var head = document.createElement("span");
                head.className = "search-head";
                var path = document.createElement("span");
                path.className = "search-path";
                path.textContent = m.path || "";
                var line = document.createElement("span");
                line.className = "search-line";
                line.textContent = "line " + m.line;
                head.appendChild(path);
                head.appendChild(line);
                var snippet = document.createElement("span");
                snippet.className = "search-snippet";
                highlight(snippet, m.content || "", query);
                item.appendChild(head);
                item.appendChild(snippet);
                item.addEventListener("click", function () {
                    var opened = false;
                    if (window.FILES && typeof window.FILES.openFile === "function") {
                        opened = window.FILES.openFile(m.path) !== false;
                    }
                    closeModal(ui.overlay);
                    if (!opened) { vsToast("Open " + m.path + " from the explorer", "info"); }
                });
                results.appendChild(item);
            });
        }

        function perform(query) {
            if (!query) { showEmpty("Type at least one character to search."); return; }
            showEmpty("Searching\u2026");
            fetch("/api/features/search", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ room_code: A.roomCode, query: query })
            })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!data.ok) { showEmpty(data.error || "Search failed"); return; }
                var count = document.createElement("div");
                count.className = "search-count";
                count.textContent = data.total + " match" + (data.total === 1 ? "" : "es") +
                    (data.total > 100 ? " (showing first 100)" : "");
                renderMatches(data.matches || [], query);
                results.insertBefore(count, results.firstChild);
            })
            .catch(function () { showEmpty("Could not reach the server"); });
        }

        input.addEventListener("input", function () {
            var q = this.value.trim();
            if (timer) { clearTimeout(timer); }
            if (q === lastQuery) { return; }
            timer = setTimeout(function () { lastQuery = q; perform(q); }, 250);
        });
        input.focus();
    }
    window.VS_SEARCH = { open: openSearch };

    /* ------------------------------------------------------------------
       8. Code statistics
       ------------------------------------------------------------------ */
    function computeStats() {
        var A = app();
        var files = (A && A.files) || [];
        var stats = { files: 0, lines: 0, chars: 0, languages: {} };
        files.forEach(function (f) {
            if (!f || f.kind !== "file") { return; }
            var content = f.content || "";
            stats.files += 1;
            stats.lines += content ? content.split("\n").length : 0;
            stats.chars += content.length;
            var lang = f.language || "python";
            stats.languages[lang] = (stats.languages[lang] || 0) + 1;
        });
        return stats;
    }
    function paintStats() {
        var s = computeStats();
        var targets = { "stat-files": s.files, "stat-lines": s.lines, "stat-chars": s.chars,
                        "stat-langs": Object.keys(s.languages).length };
        Object.keys(targets).forEach(function (id) {
            var el = byId(id);
            if (el) { el.textContent = String(targets[id]); }
        });
        try { document.dispatchEvent(new CustomEvent("vibe:stats", { detail: s })); } catch (e) { /* noop */ }
        return s;
    }
    window.VS_STATS = { get: computeStats, refresh: paintStats };

    /* ------------------------------------------------------------------
       9. Avatars
       ------------------------------------------------------------------ */
    function paintAvatars(root) {
        var nodes = (root || document).querySelectorAll("[data-avatar]");
        for (var i = 0; i < nodes.length; i++) {
            var node = nodes[i];
            if (node.dataset.vsAvatarDone === "1") { continue; }
            var name = node.getAttribute("data-avatar") || "";
            node.textContent = initials(name);
            node.style.background = hashColor(name);
            node.dataset.vsAvatarDone = "1";
        }
    }
    window.vsAvatar = function (name) {
        return { initials: initials(name), color: hashColor(name) };
    };

    /* ------------------------------------------------------------------
       10. Typing indicator
       ------------------------------------------------------------------ */
    function showTyping(name) {
        var el = byId("typing-indicator");
        if (!el) {
            el = document.createElement("div");
            el.id = "typing-indicator";
            document.body.appendChild(el);
        }
        el.textContent = (name || "Someone") + " is typing\u2026";
        el.classList.add("show");
        if (showTyping._t) { clearTimeout(showTyping._t); }
        showTyping._t = setTimeout(function () { el.classList.remove("show"); }, 2000);
    }

    function initTyping() {
        var A = app();
        if (!A || !A.roomCode) { return; }
        var attempts = 0;
        var timer = setInterval(function () {
            attempts += 1;
            if (window.SOCKET) {
                clearInterval(timer);
                window.SOCKET.on("typing", function (data) {
                    if (data && data.name !== (A.user && A.user.username)) { showTyping(data.name); }
                });
                var last = 0;
                document.addEventListener("input", function (e) {
                    if (!e.target.closest || !e.target.closest(".chat-form input")) { return; }
                    var now = Date.now();
                    if (now - last < 1500) { return; }
                    last = now;
                    try { window.SOCKET.emit("typing", { code: A.roomCode }); } catch (err) { /* noop */ }
                });
            } else if (attempts > 40) { clearInterval(timer); }
        }, 250);
    }

    /* ------------------------------------------------------------------
       11. Global keyboard shortcuts
       ------------------------------------------------------------------ */
    function initKeys() {
        document.addEventListener("keydown", function (e) {
            var mod = e.ctrlKey || e.metaKey;
            var key = (e.key || "").toLowerCase();

            if (mod && key === "k") {
                e.preventDefault(); e.stopPropagation(); openCommands(); return;
            }
            if (mod && e.shiftKey && key === "f") {
                e.preventDefault(); e.stopPropagation(); openSearch(); return;
            }
            if (mod && key === "s") {
                e.preventDefault();
                var save = byId("save-version-btn");
                if (save && !save.disabled) { save.click(); }
                else { vsToast("Save a version from a room", "info"); }
                return;
            }
            if (mod && key === "/") {
                e.preventDefault(); openShortcuts(); return;
            }
            if (e.key === "Escape") {
                var open = document.querySelector(".cmd-palette, .shortcuts-modal, .search-modal");
                if (open) { e.preventDefault(); closeModal(open); }
                return;
            }
            if (e.key === "?" && !mod && !isTyping(e.target) && !anyModalOpen()) {
                e.preventDefault(); openShortcuts();
            }
        });

        document.addEventListener("click", function (e) {
            if (e.target.closest && e.target.closest("[data-command-palette]")) {
                e.preventDefault(); openCommands();
            }
            if (e.target.closest && e.target.closest("[data-shortcuts]")) {
                e.preventDefault(); openShortcuts();
            }
            if (e.target.closest && e.target.closest("[data-search-files]")) {
                e.preventDefault(); openSearch();
            }
        });
    }

    /* ------------------------------------------------------------------
       Boot
       ------------------------------------------------------------------ */
    function boot() {
        var inits = [initTheme, initReveals, initFocus, initKeys, initTyping,
                     function () { paintAvatars(); paintStats(); }];
        inits.forEach(function (fn) {
            try { fn(); } catch (err) { if (window.console) { console.warn("enhance:", err); } }
        });

        // Keep stats/avatars fresh as the room changes.
        document.addEventListener("vibe:code-changed", function () {
            try { paintStats(); } catch (e) { /* noop */ }
        });
        document.addEventListener("vibe:theme-changed", function () {
            try { paintAvatars(); } catch (e) { /* noop */ }
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", boot);
    } else {
        boot();
    }
})();
