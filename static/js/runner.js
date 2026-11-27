/* runner.js - built-in code runner.
 *
 * - HTML / CSS / JavaScript : runs in the browser preview iframe.
 * - Python / Java / C#      : POST to /api/run -> server executes in a
 *                             controlled subprocess (timeout, output limit).
 */

(function () {
    "use strict";

    var APP = window.APP;
    var CONSOLE_MAX = 20000;

    function busy(on) {
        var btn = document.getElementById("run-btn");
        if (btn) {
            btn.disabled = on || APP.readOnly;
            btn.textContent = on ? "Running..." : "▶ Run";
        }
    }

    /* ---- tab switching ---- */
    function selectTab(which) {
        var map = {
            console: "console-output",
            preview: "preview-frame",
            ai: "ai-output",
            log: "log-output"
        };
        document.querySelectorAll(".otab").forEach(function (t) {
            t.classList.toggle("active", t.dataset.tab === which);
        });
        document.querySelectorAll(".output-view").forEach(function (v) {
            v.classList.toggle("active", v.id === map[which]);
        });
        if (window.PANEL) { window.PANEL.relayout(); }
    }

    function showConsole() { selectTab("console"); }
    function showPreview() { selectTab("preview"); }
    function showAI() { selectTab("ai"); }
    function showLog() { selectTab("log"); }

    document.querySelectorAll(".otab").forEach(function (tab) {
        tab.addEventListener("click", function () { selectTab(this.dataset.tab); });
    });

    var clearBtn = document.getElementById("clear-output-btn");
    if (clearBtn) {
        clearBtn.addEventListener("click", function () {
            var c = document.getElementById("console-output");
            if (c) { c.textContent = ""; }
        });
    }

    function writeOutput(text) {
        var c = document.getElementById("console-output");
        if (!c) { return; }
        if (text.length > CONSOLE_MAX) {
            text = "...[earlier output trimmed]...\n" + text.slice(-CONSOLE_MAX);
        }
        c.textContent = text;
        c.scrollTop = c.scrollHeight;
        showConsole();
    }

    /* ---- browser-side preview ---- */

    /* Wrap a bare CSS or JS file in a runnable HTML document so the
     * Preview tab is useful for every template, not just 'html'. */
    function resolveRoomAsset(ref, from) {
        if(!ref || /^[a-z][a-z0-9+.-]*:/i.test(ref) || ref.startsWith("//") || ref.startsWith("#"))return null;
        try {
            var base=new URL(from || "index.html","https://room.invalid/");
            var url=new URL(ref,base);
            if(url.origin!=="https://room.invalid")return null;
            var path=decodeURIComponent(url.pathname.slice(1));
            return (APP.files||[]).find(function(f){return f.kind==="file" && f.path===path;})||null;
        }catch(e){return null;}
    }
    function rewriteCSS(code,from) {
        return code.replace(/url\(\s*(["']?)(.*?)\1\s*\)/gi,function(all,q,ref){var f=resolveRoomAsset(ref,from);return f && f.language==="image"?'url("'+f.content+'")':all;});
    }
    function roomHTML(code,from) {
        var doc=new DOMParser().parseFromString(code,"text/html");
        doc.querySelectorAll("base,meta[http-equiv]").forEach(function(n){n.remove();});
        doc.querySelectorAll("[src],[poster]").forEach(function(el){["src","poster"].forEach(function(attr){var f=resolveRoomAsset(el.getAttribute(attr),from);if(f && f.language==="image"){el.setAttribute(attr,f.content);}else if(f && el.tagName==="SCRIPT" && f.language==="javascript"){el.setAttribute(attr,"data:text/javascript;charset=utf-8,"+encodeURIComponent(f.content));}});});
        doc.querySelectorAll('link[rel="stylesheet"][href]').forEach(function(el){var f=resolveRoomAsset(el.getAttribute("href"),from);if(f && f.language==="css"){var style=doc.createElement("style");style.textContent=rewriteCSS(f.content,f.path).replace(/<\/style/gi,"<\\/style");el.replaceWith(style);}});
        doc.querySelectorAll("style").forEach(function(el){el.textContent=rewriteCSS(el.textContent,from).replace(/<\/style/gi,"<\\/style");});
        doc.querySelectorAll("[style]").forEach(function(el){el.setAttribute("style",rewriteCSS(el.getAttribute("style"),from));});
        // Prevent preview scripts from calling app APIs or accessing its session.
        var meta=doc.createElement("meta");meta.httpEquiv="Content-Security-Policy";meta.content="default-src 'none'; img-src data: https:; style-src 'unsafe-inline' data: https:; script-src 'unsafe-inline' data:; font-src data: https:; connect-src 'none'; form-action 'none'; base-uri 'none'";doc.head.prepend(meta);
        return "<!doctype html>"+doc.documentElement.outerHTML;
    }
    function buildPreviewDocument() {
        var code = window.VS.getCode();
        var lang = window.VS.language;
        if (lang === "html") { return roomHTML(code, APP.activePath || "index.html"); }
        if (lang === "css") {
            return "<!DOCTYPE html><html><head><meta charset='utf-8'><style>\n" +
                code + "\n</style></head><body>\n" +
                "<h1>Heading</h1><p>Paragraph text.</p>\n" +
                "<button class='btn-x'>Button</button>\n" +
                "</body></html>";
        }
        return "<!DOCTYPE html><html><head><meta charset='utf-8'></head><body>\n" +
            "<h1 id='out'>VibeSpace JS output</h1>\n" +
            "<pre id='log'></pre>\n" +
            "<script>\n" +
            "var log=document.getElementById('log');\n" +
            "console.log=function(){log.textContent+=Array.prototype.join.call(arguments,' ')+'\\n';};\n" +
            "console.error=console.log;console.warn=console.log;\n" +
            "window.onerror=function(m){log.textContent+='ERROR: '+m+'\\n';};\n" +
            code + "\n" +
            "<\/script>\n</body></html>";
    }

    function runPreview() {
        var iframe = document.getElementById("preview-frame");
        if (!iframe) { return; }
        iframe.setAttribute("sandbox", "allow-scripts allow-modals");
        iframe.srcdoc = buildPreviewDocument();
        showPreview();
        toast("Preview refreshed");
    }

    /* ---- server-side run ---- */
    function runServer() {
        if (APP.readOnly) {
            toast("View-only access cannot run changes");
            return;
        }
        busy(true);
        var code = window.VS.getCode();
        fetch("/api/run", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                language: window.VS.language,
                code: code,
                room_code: APP.roomCode
            })
        })
        .then(function (r) { return r.json(); })
        .then(function (data) {
            var out = "";
            out += "=== Output ===\n" + (data.stdout || "") + "\n";
            if (data.stderr) { out += "\n=== Errors / stderr ===\n" + data.stderr + "\n"; }
            if (data.note) { out += "\n" + data.note + "\n"; }
            if (data.ok && !data.stdout && !data.stderr) { out += "(no output)\n"; }
            writeOutput(out);
        })
        .catch(function (err) {
            writeOutput("Run failed - is the server running?\n" + err);
        })
        .finally(function () { busy(false); });
    }

    function run() {
        var lang = window.VS.language;
        if (lang === "html" || lang === "css" || lang === "javascript") {
            /* Preview is read-only, so viewers may use it too. */
            runPreview();
        } else {
            runServer();
        }
    }

    var runBtn = document.getElementById("run-btn");
    if (runBtn) {
        runBtn.addEventListener("click", run);
        runBtn.disabled = !!APP.readOnly;
    }

    /* Ctrl+Enter runs, like every real editor. */
    document.addEventListener("keydown", function (e) {
        if (e.ctrlKey && e.key === "Enter") {
            e.preventDefault();
            run();
        }
    });

    window.RUNNER = {
        showConsole: showConsole,
        showPreview: showPreview,
        showAI: showAI,
        showLog: showLog,
        run: run
    };
})();
