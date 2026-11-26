/* dashboard.js — snippet library browser (offline catalog from /api/snippets) */
(function () {
    "use strict";

    function esc(text) {
        var node = document.createElement("div");
        node.textContent = text == null ? "" : String(text);
        return node.innerHTML;
    }

    function render(snippets) {
        var panel = document.getElementById("snippets-panel");
        if (!panel) { return; }
        panel.innerHTML = "";
        if (!snippets.length) {
            panel.textContent = "No snippets available.";
            return;
        }
        snippets.forEach(function (s) {
            var row = document.createElement("div");
            row.className = "panel-soft";
            row.style.cssText = "padding:12px 14px; border-radius:10px; margin-bottom:10px;";

            var top = document.createElement("div");
            top.style.cssText = "display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;";
            var label = document.createElement("strong");
            label.textContent = s.label;
            var lang = document.createElement("span");
            lang.className = "badge-soft";
            lang.textContent = s.language;
            var copy = document.createElement("button");
            copy.type = "button";
            copy.className = "btn btn-ghost btn-sm";
            copy.style.marginLeft = "auto";
            copy.textContent = "Copy";
            copy.addEventListener("click", function () { window.vsCopy(s.code); });
            top.appendChild(label);
            top.appendChild(lang);
            top.appendChild(copy);

            var desc = document.createElement("p");
            desc.style.cssText = "color:var(--muted); font-size:.8rem; margin-bottom:8px;";
            desc.textContent = s.description;

            var pre = document.createElement("pre");
            pre.style.cssText = "background:var(--bg-2); border:1px solid var(--border); border-radius:8px; padding:10px; font-family:var(--mono); font-size:.75rem; overflow:auto; max-height:150px; white-space:pre;";
            pre.textContent = s.code;

            row.appendChild(top);
            row.appendChild(desc);
            row.appendChild(pre);
            panel.appendChild(row);
        });
    }

    function load() {
        var panel = document.getElementById("snippets-panel");
        if (!panel) { return; }
        panel.style.display = "block";
        if (panel.dataset.loaded === "1") { return; }
        panel.textContent = "Loading snippets…";
        fetch("/api/snippets")
            .then(function (r) { return r.json(); })
            .then(function (data) {
                panel.dataset.loaded = "1";
                if (data.ok) { render(data.snippets || []); }
                else { panel.textContent = data.error || "Could not load snippets"; }
            })
            .catch(function () { panel.textContent = "Could not reach the server"; });
    }

    document.addEventListener("DOMContentLoaded", function () {
        var btn = document.getElementById("snippets-btn");
        if (btn) { btn.addEventListener("click", load); }
    });
})();
