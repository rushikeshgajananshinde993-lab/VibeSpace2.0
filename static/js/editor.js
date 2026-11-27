/* editor.js - Monaco setup + toolbar controls for VibeSpace.
 *
 * Hotel Monaco locally (offline): we load loader.js from /static/monaco
 * and point the AMD loader at the local "vs" folder.
 */

(function () {
    "use strict";

    var APP = window.APP;
    var MONACO_PREFIX = "/static/monaco";
    var editorHost = document.getElementById("editor-host");

    var monaco = null;
    var editor = null;
    var applyingRemote = false;

    /* Expose a small event bus so other scripts can act after Monaco is ready. */
    var readyHandlers = [];
    window.afterMonacoReady = function (fn) {
        if (monaco) { fn(monaco, editor); } else { readyHandlers.push(fn); }
    };

    var languageMap = {
        plaintext: "plaintext",
        python: "python",
        html: "html",
        css: "css",
        javascript: "javascript",
        java: "java",
        csharp: "csharp"
    };

    function monacoLanguage(lang) {
        return languageMap[lang] || "python";
    }

    function setLanguage(newLang) {
        APP.language = newLang;
        /* Monaco may still be loading - only switch the model when ready. */
        if (monaco && editor) {
            monaco.editor.setModelLanguage(editor.getModel(), monacoLanguage(newLang));
        }
        var sel = document.getElementById("language-select");
        if (sel) { sel.value = newLang; }
    }

    function getCode() {
        return editor ? editor.getValue() : "";
    }

    /* setCode works even before Monaco finished loading: the text is
       remembered and applied as soon as the editor exists. */
    var pendingCode = null;
    window.VS = {
        getCode: getCode,
        setCode: function (code) {
            if (!editor) { pendingCode = code; return; }
            applyingRemote = true;
            editor.setValue(code || "");
            applyingRemote = false;
        },
        get language() { return APP.language; },
        getMonaco: function () { return monaco; },
        getEditor: function () { return editor; },
        isApplyingRemote: function () { return applyingRemote; },
        setLang: setLanguage,
        getActivePath: function () {
            return window.FILES ? window.FILES.getActivePath() : null;
        }
    };

    /* ---- Create Monaco editor ---- */
    /* Workers cannot resolve relative URLs, so give them an absolute
       bootstrap that importScripts() the locally hosted worker file. */
    self.MonacoEnvironment = {
        getWorkerUrl: function (moduleId, label) {
            var baseUrl = location.origin + MONACO_PREFIX + "/";
            var bootstrap =
                "self.MonacoEnvironment={baseUrl:'" + baseUrl + "'};" +
                "importScripts('" + baseUrl + "vs/base/worker/workerMain.js');";
            return "data:text/javascript;charset=utf-8," + encodeURIComponent(bootstrap);
        }
    };
    window.require.config({ paths: { vs: MONACO_PREFIX + "/vs" } });
    window.require(["vs/editor/editor.main"], function () {
        monaco = window.monaco;

        editor = monaco.editor.create(editorHost, {
            value: "",
            language: monacoLanguage(APP.language),
            theme: "vs-dark",
            automaticLayout: true,
            fontSize: 14,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            wordWrap: "on",
            readOnly: !!APP.readOnly,
            domReadOnly: !!APP.readOnly
        });

        if (pendingCode !== null) {
            applyingRemote = true;
            editor.setValue(pendingCode || "");
            applyingRemote = false;
            pendingCode = null;
        }

        if (APP.readOnly) {
            /* A viewer can still run the preview and read the analysis. */
            var saveBtn = document.getElementById("save-version-btn");
            if (saveBtn) { saveBtn.disabled = true; saveBtn.title = "View-only access"; }
        }

        var debounceTimers = {};
        editor.onDidChangeModelContent(function () {
            if (applyingRemote) { return; }
            var path = window.FILES && FILES.getActivePath();
            if (!path || APP.readOnly) { return; }
            var code = editor.getValue(), language = APP.language;
            FILES.remember(path, code, language);
            clearTimeout(debounceTimers[path]);
            debounceTimers[path] = setTimeout(function () {
                document.dispatchEvent(new CustomEvent("vibe:code-changed", {detail:{path:path,code:code,language:language}}));
            }, 150);
        });

        editor.onDidChangeCursorPosition(function (e) {
            var ev = new CustomEvent("vibe:cursor-moved", {
                detail: { line: e.position.lineNumber, column: e.position.column }
            });
            document.dispatchEvent(ev);
            var sb = document.getElementById("sb-pos");
            if (sb) { sb.textContent = "Ln " + e.position.lineNumber + ", Col " + e.position.column; }
        });

        readyHandlers.forEach(function (fn) { fn(monaco, editor); });
        readyHandlers = [];
    });

    /* ---- Toolbar: language selector ---- */
    document.getElementById("language-select").addEventListener("change", function () {
        setLanguage(this.value);
        document.dispatchEvent(new CustomEvent("vibe:language-changed",
            { detail: { language: this.value } }));
    });

    /* ---- Toolbar: template selector ---- */
    document.getElementById("template-select").addEventListener("change", function () {
        var lang = this.value;
        if (!lang || APP.readOnly) { this.value = ""; return; }
        var path = window.FILES && FILES.getActivePath();
        if (!path) { toast("Create or open a file first"); return; }
        if (window.VS.getCode().trim() && !confirm("Replace the current file with this starter?")) { this.value = ""; return; }
        fetch("/api/template", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ language: lang })
        })
        .then(function (r) { return r.json(); })
        .then(function (data) {
            if (data.ok && window.VS) {
                return fetch("/api/file/save", {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({room_code:APP.roomCode,path:path,content:data.code,language:data.language,sid:window.SOCKET && SOCKET.id})}).then(function(r){return r.json();}).then(function(saved){
                    if(!saved.ok){throw new Error(saved.error || "Save failed");} FILES.remember(path,data.code,data.language);
                    if(FILES.getActivePath()===path){VS.setCode(data.code);VS.setLang(data.language);} toast("Template loaded: " + lang);
                });
            }
        })
        .catch(function () { toast("Could not load template"); });
        this.value = "";
    });

    /* ---- Toolbar: save version ---- */
    var saveVersionBtn = document.getElementById("save-version-btn");
    if (saveVersionBtn) {
        saveVersionBtn.addEventListener("click", function () { saveVersion(); });
    }

    /* ---- Copy link ---- */
    document.getElementById("copy-link-btn").addEventListener("click", function () {
        var link = window.location.origin + "/join/" + APP.roomCode;
        if (["localhost", "127.0.0.1", "0.0.0.0"].indexOf(location.hostname) !== -1) { prompt("Localhost works only on this device. Use the LAN IP or deployed URL in this link:", link); return; }

        // Clipboard API can be denied (insecure origin, embedded browser,
        // strict permissions). Always fall back instead of throwing.
        function legacyCopy() {
            try {
                var ta = document.createElement("textarea");
                ta.value = link;
                ta.setAttribute("readonly", "");
                ta.style.position = "fixed";
                ta.style.opacity = "0";
                document.body.appendChild(ta);
                ta.select();
                document.execCommand("copy");
                document.body.removeChild(ta);
                toast("Link copied: " + link);
            } catch (e) {
                prompt("Copy this room link:", link);
            }
        }

        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(link).then(function () {
                toast("Link copied: " + link);
            }).catch(legacyCopy);
        } else {
            legacyCopy();
        }
    });

    /* ---- Versions modal ---- */
    document.getElementById("versions-btn").addEventListener("click", function () {
        loadVersions();
    });

    window.VS.saveVersion = saveVersion;
    window.VS.loadVersions = loadVersions;

    function saveVersion() {
        /* The server snapshots EVERY file in the room as one JSON version. */
        fetch("/api/version/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ room_code: APP.roomCode, language: APP.language })
        })
        .then(function (r) { return r.json(); })
        .then(function (data) {
            if (data.ok) {
                toast("Version saved (all files)");
                APP.versions = data.versions;
            } else {
                toast(data.error || "Save failed");
            }
        })
        .catch(function () { toast("Save failed - is server running?"); });
    }

    function loadVersions() {
        fetch("/api/room/" + APP.roomCode + "/versions")
        .then(function (r) { return r.json(); })
        .then(function (data) {
            renderVersions(data.versions || []);
            document.getElementById("versions-modal").style.display = "flex";
        })
        .catch(function () { toast("Could not load versions"); });
    }

    /* Snapshot helpers: a version is JSON {files:{path:{content,language}}} */
    function snapshotFiles(version) {
        try {
            var blob = JSON.parse(version.code);
            if (blob && blob.files) { return blob.files; }
        } catch (e) { /* legacy single-file version */ }
        return null;
    }
    function snapshotCount(version) {
        var snap = snapshotFiles(version);
        return snap ? Object.keys(snap).length : 1;
    }

    function renderVersions(versions) {
        var box = document.getElementById("versions-list");
        box.innerHTML = "";
        if (!versions.length) {
            box.innerHTML = "<p style='color:var(--muted)'>No versions saved yet. Use 'Save v'.</p>";
            return;
        }
        var table = document.createElement("table");
        table.style.width = "100%";
        table.style.borderCollapse = "collapse";

        var head = document.createElement("tr");
        ["Version", "User", "Files", "Saved", "Actions"].forEach(function (h) {
            var th = document.createElement("th");
            th.textContent = h;
            th.style.cssText = "text-align:left;padding:8px;color:var(--muted)";
            head.appendChild(th);
        });
        table.appendChild(head);

        versions.forEach(function (v, i) {
            var tr = document.createElement("tr");
            tr.style.borderTop = "1px solid var(--border)";
            var cells = ["#" + (versions.length - i), v.username || "-",
                         snapshotCount(v) + " file(s)", v.created_at || "-"];
            cells.forEach(function (c) {
                var td = document.createElement("td");
                td.textContent = c;
                td.style.padding = "8px";
                tr.appendChild(td);
            });

            var actTd = document.createElement("td");
            actTd.style.padding = "8px";

            var restore = makeBtn("Restore", function () { restoreVersion(v.id); });
            var compare = makeBtn("Compare", function () { showDiff(v); });
            if (APP.readOnly) { restore.disabled = true; compare.disabled = true; }
            actTd.appendChild(restore);
            actTd.appendChild(compare);
            tr.appendChild(actTd);
            table.appendChild(tr);
        });
        box.appendChild(table);
    }

    function makeBtn(label, handler) {
        var b = document.createElement("button");
        b.className = "btn btn-xs";
        b.textContent = label;
        b.style.marginRight = "6px";
        b.addEventListener("click", handler);
        return b;
    }

    function restoreVersion(versionId) {
        if (!confirm("Restore this version?\n\nYour current files will be replaced by the snapshot. " +
                     "(Save a version first if you want to keep them.)")) { return; }
        fetch("/api/version/restore", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ version_id: versionId })
        })
        .then(function (r) { return r.json(); })
        .then(function (data) {
            if (data.ok) {
                toast("Version restored");
                setTimeout(function () { window.location.reload(); }, 400);
            } else {
                toast(data.error || "Restore failed");
            }
        })
        .catch(function () { toast("Restore failed"); });
    }

    /* Compare: show +/- lines for every file in the snapshot vs the current files. */
    function showDiff(version) {
        var b = document.getElementById("version-diff");
        b.style.display = "block";
        var snap = snapshotFiles(version);
        var out = [];
        var maxChars = 8000;

        function diffOne(name, oldText, newText) {
            out.push("── " + name + " ──");
            var oldLines = (oldText || "").split("\n");
            var newLines = (newText || "").split("\n");
            var max = Math.max(oldLines.length, newLines.length);
            for (var i = 0; i < max; i++) {
                var a = oldLines[i] === undefined ? "" : oldLines[i];
                var c = newLines[i] === undefined ? "" : newLines[i];
                if (a === c) { out.push("   " + a); }
                else { out.push("-  " + a); out.push("+  " + c); }
            }
            out.push("");
        }

        if (snap) {
            Object.keys(snap).forEach(function (path) {
                var current = window.FILES ? window.FILES.getContent(path) : null;
                diffOne(path, current, snap[path].content);
            });
        } else {
            /* legacy version = one file of raw code */
            var name = (window.FILES && window.FILES.getActivePath()) || "code";
            diffOne(name, window.VS.getCode(), version.code);
        }
        document.getElementById("diff-text").textContent = out.join("\n").slice(0, maxChars);
    }
})();