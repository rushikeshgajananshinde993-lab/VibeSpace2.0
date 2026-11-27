/* files.js - the Explorer sidebar, file tabs and quick open (Ctrl+P).
 *
 * How it works (viva version):
 *   - every room owns a list of folders + files (see database.room_files)
 *   - this list lives in window.APP.files and is refreshed by the server
 *   - clicking a file opens it in Monaco; open files appear as tabs
 *   - typing auto-saves: collaboration.js sends code_change with the file
 *     path and the server writes it to SQLite
 */

(function () {
    "use strict";

    var APP = window.APP;
    var files = APP.files || [];        // [{kind, path, language, content, ...}]
    var tabs = [];                      // open file paths (tab bar)
    var activePath = APP.activePath || null;
    var selectedDir = "";               // folder where "+ File" will create
    var expanded = {};                  // folder path -> true/false (session only)

    /* ---------- small helpers ---------- */
    function esc(s) {
        var d = document.createElement("div");
        d.textContent = (s === null || s === undefined) ? "" : String(s);
        return d.innerHTML;
    }
    function byPath(path) {
        for (var i = 0; i < files.length; i++) {
            if (files[i].path === path) { return files[i]; }
        }
        return null;
    }
    function fileLang(path) {
        var f = byPath(path);
        if (f && f.language) { return f.language; }
        var name = path.split("/").pop() || "";
        var ext = name.indexOf(".") > -1 ? name.split(".").pop().toLowerCase() : "";
        return ({ py: "python", js: "javascript", cs: "csharp",
                  html: "html", css: "css", java: "java" })[ext] || "python";
    }
    function baseName(path) { return path.split("/").pop() || path; }
    function parentOf(path) { return path.indexOf("/") > -1 ? path.slice(0, path.lastIndexOf("/")) : ""; }
    function isDescendant(path, ofPath) { return path.indexOf(ofPath + "/") === 0; }
    function validName(n) { return /^[A-Za-z0-9_\-\. ]{1,80}$/.test(n) && n !== "." && n !== ".."; }

    function markSaved(text) {
        var el = document.getElementById("sb-saved");
        if (!el) { return; }
        /* Keep the last save state visible until the next edit. */
        el.textContent = text || "";
    }

    /* ---------- status bar ---------- */
    function renderStatus() {
        var f = document.getElementById("sb-file");
        var l = document.getElementById("sb-lang");
        if (f) { f.textContent = activePath || "No file open"; }
        if (l) { l.textContent = activePath ? fileLang(activePath) : "—"; }
        var sel = document.getElementById("language-select");
        if (sel && activePath) { sel.value = fileLang(activePath); }
    }

    /* ---------- explorer tree ---------- */
    function childrenOf(dir) {
        return files.filter(function (f) { return parentOf(f.path) === dir; });
    }

    function renderTree() {
        var box = document.getElementById("file-tree");
        if (!box) { return; }
        box.innerHTML = "";
        if (!files.length) {
            box.innerHTML = "<p class='hint' style='padding:10px'>No files yet.</p>";
            return;
        }
        function drawInto(container, dir, depth) {
            var kids = childrenOf(dir).sort(function (a, b) {
                if (a.kind !== b.kind) { return a.kind === "folder" ? -1 : 1; }
                return a.path.localeCompare(b.path);
            });
            kids.forEach(function (item) {
                var row = document.createElement("div");
                row.className = "tree-row" +
                    (item.path === activePath ? " active" : "") +
                    (item.kind === "folder" && item.path === selectedDir ? " dir-selected" : "");
                row.style.paddingLeft = (10 + depth * 14) + "px";
                row.title = item.path;

                if (item.kind === "folder") {
                    var chev = document.createElement("span");
                    chev.className = "tree-chevron";
                    chev.textContent = (expanded[item.path] === false) ? "▸" : "▾";
                    row.appendChild(chev);
                }
                var icon = document.createElement("span");
                icon.className = "tree-icon " + (item.kind === "folder" ? "icon-folder" : "icon-file");
                icon.textContent = item.kind === "folder" ? "▤" : "▢";
                row.appendChild(icon);
                var name = document.createElement("span");
                name.className = "tree-name";
                name.textContent = baseName(item.path);
                row.appendChild(name);

                if (!APP.readOnly) {
                    var acts = document.createElement("span");
                    acts.className = "tree-actions";
                    var ren = document.createElement("button");
                    ren.className = "tree-act"; ren.textContent = "✎"; ren.title = "Rename";
                    ren.addEventListener("click", function (e) { e.stopPropagation(); startRename(item); });
                    var del = document.createElement("button");
                    del.className = "tree-act danger"; del.textContent = "✕"; del.title = "Delete";
                    del.addEventListener("click", function (e) { e.stopPropagation(); removeEntry(item); });
                    acts.appendChild(ren); acts.appendChild(del);
                    row.appendChild(acts);
                }

                row.addEventListener("click", function () {
                    if (item.kind === "folder") {
                        selectedDir = item.path;
                        expanded[item.path] = (expanded[item.path] === false);
                        renderTree();
                    } else {
                        openFile(item.path);
                    }
                });

                container.appendChild(row);
                if (item.kind === "folder" && expanded[item.path] !== false) {
                    var nest = document.createElement("div");
                    container.appendChild(nest);
                    drawInto(nest, item.path, depth + 1);
                }
            });
        }
        drawInto(box, "", 0);
    }

    /* ---------- tabs ---------- */
    function renderTabs() {
        var bar = document.getElementById("tabs-bar");
        if (!bar) { return; }
        bar.innerHTML = "";
        tabs.forEach(function (path) {
            var tab = document.createElement("div");
            tab.className = "tab" + (path === activePath ? " active" : "");
            tab.title = path;
            var name = document.createElement("span");
            name.textContent = baseName(path);
            tab.appendChild(name);
            if (!APP.readOnly || tabs.length > 1) {
                var x = document.createElement("span");
                x.className = "tab-close";
                x.textContent = "×";
                x.title = "Close";
                x.addEventListener("click", function (e) { e.stopPropagation(); closeTab(path); });
                tab.appendChild(x);
            }
            tab.addEventListener("mousedown", function (e) {
                if (e.button === 1) { e.preventDefault(); closeTab(path); return; }
                openFile(path);
            });
            bar.appendChild(tab);
        });
    }

    function openFile(path) {
        var f = byPath(path);
        if (!f || f.kind !== "file") { return; }
        if (f.language === "image") { showImportedImage(f); return; }
        if (path !== activePath) {
            activePath = path;
            APP.activePath = path;
            APP.language = f.language;
            if (window.VS && window.VS.setCode) { window.VS.setCode(f.content || ""); }
            if (window.VS && window.VS.setLang) { window.VS.setLang(f.language || "python"); }
            try { history.replaceState(null, "", "/room/" + APP.roomCode + "?file=" + encodeURIComponent(path)); }
            catch (e) { /* ignore */ }
        }
        if (tabs.indexOf(path) === -1) { tabs.push(path); }
        renderTabs(); renderTree(); renderStatus();
    }

    function closeTab(path) {
        var i = tabs.indexOf(path);
        if (i === -1) { return; }
        tabs.splice(i, 1);
        if (path === activePath) {
            activePath = null;
            if (tabs.length) { openFile(tabs[Math.max(0, i - 1)]); return; }
            APP.activePath = null;
            if (window.VS && window.VS.setCode) { window.VS.setCode(""); }
        }
        renderTabs(); renderTree(); renderStatus();
    }

    /* ---------- server calls ---------- */
    function post(url, body) {
        return fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        }).then(function (r) { return r.json(); });
    }

    function applyFileList(list) {
        if (!Array.isArray(list)) { return; }
        files = list;
        APP.files = list;
        // drop tabs whose file disappeared (or was renamed away)
        tabs = tabs.filter(function (p) { return !!byPath(p) && byPath(p).kind === "file"; });
        if (activePath && (!byPath(activePath) || byPath(activePath).kind !== "file")) {
            activePath = null;
        }
        if (!activePath) {
            var first = files.filter(function (f) { return f.kind === "file" && f.language !== "image"; })[0];
            if (first) { activePath = first.path; APP.activePath = first.path; }
        }
        if (activePath && tabs.indexOf(activePath) === -1) { tabs.push(activePath); }
        if (activePath) {
            var f = byPath(activePath);
            if (window.VS && window.VS.setCode) { window.VS.setCode(f ? (f.content || "") : ""); }
            if (f && window.VS && window.VS.setLang) { window.VS.setLang(f.language || "python"); }
        }
        renderTree(); renderTabs(); renderStatus();
    }

    function createEntry(kind, name, dir) {
        name = (name || "").trim();
        if (!validName(name)) { toast("Invalid name. Letters, numbers, _ - . and spaces only."); return; }
        var path = dir ? dir + "/" + name : name;
        if (byPath(path)) { toast("That name already exists"); return; }
        post("/api/files/create", { room_code: APP.roomCode, kind: kind, path: path })
            .then(function (d) {
                if (!d.ok) { toast(d.error || "Could not create"); return; }
                expanded[dir] = true;
                applyFileList(d.files);
                if (kind === "file") { openFile(d.path); }
                toast((kind === "folder" ? "Folder" : "File") + " created: " + name);
            })
            .catch(function () { toast("Could not create - is the server running?"); });
    }

    function startRename(item) {
        var box = document.getElementById("file-tree");
        var rows = box ? box.querySelectorAll(".tree-row") : [];
        var target = null;
        rows.forEach(function (r) { if (r.title === item.path) { target = r; } });
        if (!target) { return; }
        var input = document.createElement("input");
        input.className = "tree-input";
        input.value = baseName(item.path);
        target.querySelector(".tree-name").replaceWith(input);
        target.querySelector(".tree-actions").style.display = "none";
        input.focus(); input.select();

        var closed = false;
        function submit() {
            /* Enter triggers a re-render -> the input loses focus -> blur would
               fire submit a second time; a single-fire guard stops that (and
               makes Escape truly cancel). */
            if (closed) { return; }
            closed = true;
            var name = input.value.trim();
            if (name === baseName(item.path)) { renderTree(); return; }
            if (!validName(name)) { toast("Invalid name"); renderTree(); return; }
            var parent = parentOf(item.path);
            var newPath = parent ? parent + "/" + name : name;
            post("/api/files/rename", { room_code: APP.roomCode, old_path: item.path, new_path: newPath })
                .then(function (d) {
                    if (!d.ok) { toast(d.error || "Rename failed"); renderTree(); return; }
                    // remap open tabs + active file to the new path
                    tabs = tabs.map(function (p) {
                        if (p === item.path) { return newPath; }
                        if (isDescendant(p, item.path)) { return newPath + p.slice(item.path.length); }
                        return p;
                    });
                    if (activePath === item.path) { activePath = newPath; APP.activePath = newPath; }
                    else if (activePath && isDescendant(activePath, item.path)) {
                        activePath = newPath + activePath.slice(item.path.length);
                        APP.activePath = activePath;
                    }
                    applyFileList(d.files);
                    toast("Renamed to " + name);
                })
                .catch(function () { toast("Rename failed"); renderTree(); });
        }
        input.addEventListener("keydown", function (e) {
            if (e.key === "Enter") { submit(); }
            if (e.key === "Escape") { closed = true; renderTree(); }
        });
        input.addEventListener("blur", submit);
    }

    function removeEntry(item) {
        var msg = item.kind === "folder"
            ? "Delete folder '" + baseName(item.path) + "' and everything inside it?"
            : "Delete file '" + baseName(item.path) + "'?";
        if (!confirm(msg)) { return; }
        post("/api/files/delete", { room_code: APP.roomCode, path: item.path })
            .then(function (d) {
                if (!d.ok) { toast(d.error || "Delete failed"); return; }
                tabs = tabs.filter(function (p) {
                    return p !== item.path && !isDescendant(p, item.path);
                });
                applyFileList(d.files);
                toast("Deleted " + baseName(item.path));
            })
            .catch(function () { toast("Delete failed"); });
    }

    /* ---------- inline "new file / new folder" input ---------- */
    function startCreate(kind) {
        if (APP.readOnly) { return; }
        var form = document.getElementById("new-entry-form"), input = document.getElementById("new-entry-name");
        var dir = selectedDir;
        form.hidden = false;
        document.getElementById("new-entry-label").textContent = (kind === "folder" ? "New folder" : "New file") + (dir ? " in " + dir : " at root");
        input.placeholder = kind === "folder" ? "e.g. src" : "e.g. app.py";
        input.value = ""; input.focus();
        form.onsubmit = function(e) { e.preventDefault(); var name=input.value.trim(); if(!validName(name)){toast("Invalid name");return;} form.hidden=true;createEntry(kind,name,dir); };
        document.getElementById("cancel-new-entry").onclick = function(){form.hidden=true;};
        input.onkeydown=function(e){if(e.key==="Escape"){form.hidden=true;}};
    }

    /* ---------- quick open (Ctrl+P) ---------- */
    var qo = document.getElementById("quick-open");
    var qoInput = document.getElementById("quick-open-input");
    var qoList = document.getElementById("quick-open-list");

    function quickOpenShow() {
        if (!qo) { return; }
        qo.hidden = false;
        qoInput.value = "";
        quickOpenRender("");
        qoInput.focus();
    }
    function quickOpenHide() { if (qo) { qo.hidden = true; } }

    function quickOpenRender(filter) {
        if (!qoList) { return; }
        qoList.innerHTML = "";
        var lower = filter.toLowerCase();
        var matches = files.filter(function (f) {
            return f.kind === "file" && (!lower || f.path.toLowerCase().indexOf(lower) !== -1);
        });
        if (!matches.length) {
            qoList.innerHTML = "<div class='qo-empty'>No matching file</div>";
            return;
        }
        matches.forEach(function (f, i) {
            var row = document.createElement("div");
            row.className = "qo-row" + (i === 0 ? " sel" : "");
            row.textContent = f.path;
            row.addEventListener("click", function () { openFile(f.path); quickOpenHide(); });
            qoList.appendChild(row);
        });
    }

    if (qoInput) {
        qoInput.addEventListener("input", function () { quickOpenRender(qoInput.value); });
        qoInput.addEventListener("keydown", function (e) {
            if (e.key === "Escape") { quickOpenHide(); }
            if (e.key === "Enter") {
                var first = qoList && qoList.querySelector(".qo-row");
                if (first) { first.click(); }
            }
        });
        qo.addEventListener("mousedown", function (e) {
            if (e.target === qo) { quickOpenHide(); }
        });
    }

    function showImportedImage(f) {
        var dlg=document.createElement("dialog"); dlg.className="vs-import-image";
        var title=document.createElement("div"); title.textContent=f.path;
        var img=document.createElement("img"); img.src=f.content; img.alt=f.path;
        var btn=document.createElement("button"); btn.type="button"; btn.className="btn btn-xs"; btn.textContent="Close"; btn.onclick=function(){dlg.close();};
        dlg.append(title,img,btn); document.body.appendChild(dlg); dlg.addEventListener("close",function(){dlg.remove();}); dlg.showModal();
    }
    async function importSelected(input, folderMode) {
        var chosen=Array.from(input.files || []); input.value="";
        if(!chosen.length || APP.readOnly)return;
        var dir=selectedDir, ok=0, failed=[];
        if(chosen.length>50){toast("Select up to 50 files at a time");return;}
        var m=document.cookie.match(/(?:^|; )csrftoken=([^;]+)/), token=m?decodeURIComponent(m[1]):"";
        for(var f of chosen){
            var rel=folderMode?(f.webkitRelativePath || f.name):f.name;
            var path=dir?dir+"/"+rel:rel;
            if(rel.split("/").some(function(p){return p.startsWith(".") || ["node_modules","venv","__pycache__"].includes(p.toLowerCase());})){failed.push(rel);continue;}
            var fd=new FormData(); fd.append("room_code",APP.roomCode);fd.append("path",path);fd.append("file",f);
            try{var r=await fetch("/api/import/file",{method:"POST",credentials:"same-origin",headers:{"X-CSRFToken":token},body:fd});var d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||"Import failed");applyFileList(d.files);ok++;}catch(e){failed.push(rel+": "+e.message);}
        }
        toast(ok+" imported; "+failed.length+" skipped/failed");
        if(failed.length)alert("Not imported:\n"+failed.slice(0,15).join("\n"));
    }
    document.addEventListener("DOMContentLoaded",function(){
        [["import-files-btn","import-files-input",false],["import-folder-btn","import-folder-input",true]].forEach(function(a){var b=document.getElementById(a[0]),i=document.getElementById(a[1]);if(!b||!i)return;if(APP.readOnly){b.hidden=true;return;}b.onclick=function(){i.click();};i.onchange=function(){importSelected(i,a[2]);};});
    });

    /* ---------- toolbar + keyboard wiring ---------- */
    document.addEventListener("DOMContentLoaded", function () {
        var nf = document.getElementById("new-file-btn");
        var nd = document.getElementById("new-folder-btn");
        if (nf) { nf.addEventListener("click", function () { startCreate("file"); }); }
        if (nd) { nd.addEventListener("click", function () { startCreate("folder"); }); }
        if (APP.readOnly) {
            if (nf) { nf.style.display = "none"; }
            if (nd) { nd.style.display = "none"; }
        }

        /* explorer toggle (Ctrl+B, like a real editor) */
        var toggle = document.getElementById("explorer-toggle");
        function setExplorer(show) {
            document.body.classList.toggle("explorer-hidden", !show);
            try { localStorage.setItem("vibes-explorer", show ? "1" : "0"); } catch (e) { /* noop */ }
            if (window.PANEL) { window.PANEL.relayout(); }
        }
        if (toggle) {
            toggle.addEventListener("click", function () {
                setExplorer(document.body.classList.contains("explorer-hidden"));
            });
        }
        try {
            if (localStorage.getItem("vibes-explorer") === "0") { setExplorer(false); }
        } catch (e) { /* noop */ }

        /* first paint: open the active file */
        tabs = [];
        if (activePath) { tabs.push(activePath); }
        renderTree(); renderTabs(); renderStatus();
        if (activePath) {
            var f = byPath(activePath);
            if (f && window.VS && window.VS.setCode) { window.VS.setCode(f.content || ""); }
        }

        /* "Saved" flash = auto-save feedback in the status bar */
        document.addEventListener("vibe:code-changed", function () {
            markSaved("Saving…");

        });
    });

    /* language select -> remember language on the open file */
    document.addEventListener("vibe:language-changed", function (e) {
        if (!activePath) { return; }
        var f = byPath(activePath);
        if (f) { f.language = e.detail.language; renderStatus(); }
    });

    /* keyboard: Ctrl+P quick open, Ctrl+B explorer */
    document.addEventListener("keydown", function (e) {
        if ((e.ctrlKey || e.metaKey) && (e.key === "p" || e.key === "P") && !e.shiftKey) {
            e.preventDefault(); quickOpenShow();
        }
        if ((e.ctrlKey || e.metaKey) && (e.key === "b" || e.key === "B") && !e.shiftKey) {
            e.preventDefault();
            if (toggleBtn()) { toggleBtn().click(); }
        }
    });
    function toggleBtn() { return document.getElementById("explorer-toggle"); }

    /* ---------- public API used by collaboration.js ---------- */
    window.FILES = {
        remember: function(path, code, language) { var f = byPath(path); if(f) { f.content = code; f.language = language; } },
        load: applyFileList,                       // full refresh from the server
        getActivePath: function () { return activePath; },
        getContent: function (path) {
            var f = byPath(path);
            return f ? (f.content || "") : null;
        },
        /* another collaborator typed in some file -> update cache + editor */
        applyRemote: function (path, content, by) {
            var f = byPath(path);
            if (f) { f.content = content; }
            if (path === activePath && window.VS) {
                var editor = window.VS.getEditor();
                var pos = editor && editor.getPosition ? editor.getPosition() : null;
                window.VS.setCode(content || "");
                if (editor && pos && editor.setPosition) { editor.setPosition(pos); }
                if (by) { toast("Code updated by " + by); }
            }
        },
        /* a renamed file may have been open: fix activePath from outside */
        isOpen: function (path) { return tabs.indexOf(path) !== -1; },
        open: openFile,
        openFile: openFile
    };
})();
