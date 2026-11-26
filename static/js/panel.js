/* panel.js - output panel controls: minimize, maximize, drag-to-resize.
 *
 * The output panel is the bottom half of the editor. It can be:
 *   - resized by dragging the splitter on its top edge
 *   - minimized to just its tab bar
 *   - maximized to fill the whole editor area (monaco auto-resizes)
 * The chosen size is remembered per browser via localStorage.
 */

(function () {
    "use strict";

    var panel = document.getElementById("output-panel");
    var main = document.querySelector(".editor-main");
    if (!panel || !main) { return; }

    var btnMin = document.getElementById("panel-min-btn");
    var btnMax = document.getElementById("panel-max-btn");
    var resizer = document.getElementById("panel-resizer");
    var KEY = "vibes-panel-height";

    var MIN = 34;
    var MAX = 2000;

    function editor() {
        return window.VS && window.VS.getEditor ? window.VS.getEditor() : null;
    }

    /* Monaco needs a nudge whenever its container changes size. */
    function relayout() {
        var ed = editor();
        if (ed) { ed.layout(); }
        var frame = document.getElementById("preview-frame");
        if (frame) {
            try { window.dispatchEvent(new Event("resize")); } catch (e) { /* noop */ }
        }
    }

    function setHeight(px, remember) {
        if (panel.classList.contains("maximized")) { return; }
        var h = Math.max(MIN, Math.min(MAX, px));
        panel.style.height = h + "px";
        if (remember) {
            try { localStorage.setItem(KEY, String(h)); } catch (e) { /* noop */ }
        }
        relayout();
    }

    function isCollapsed() { return panel.classList.contains("collapsed"); }
    function isMaximized() { return panel.classList.contains("maximized"); }

    function minimize() {
        if (isMaximized()) { unmaximize(); return; }
        panel.classList.toggle("collapsed");
        if (btnMin) {
            btnMin.textContent = panel.classList.contains("collapsed") ? "▼" : "▲";
            btnMin.title = panel.classList.contains("collapsed") ? "Expand panel" : "Minimize panel";
        }
        relayout();
    }

    function maximize() {
        panel.classList.remove("collapsed");
        panel.classList.add("maximized");
        if (btnMax) { btnMax.classList.add("active"); btnMax.textContent = "▣"; btnMax.title = "Restore panel size"; }
        if (btnMin) { btnMin.textContent = "▲"; btnMin.title = "Minimize panel"; }
        relayout();
    }

    function unmaximize() {
        panel.classList.remove("maximized");
        if (btnMax) { btnMax.classList.remove("active"); btnMax.textContent = "□"; btnMax.title = "Maximize panel"; }
        var saved = parseInt(localStorage.getItem(KEY) || "240", 10);
        panel.style.height = (isNaN(saved) ? 240 : saved) + "px";
        relayout();
    }

    function toggleMaximize() {
        if (isMaximized()) { unmaximize(); } else { maximize(); }
    }

    if (btnMin) { btnMin.addEventListener("click", minimize); }
    if (btnMax) { btnMax.addEventListener("click", toggleMaximize); }

    /* ---- Drag to resize ---- */
    if (resizer) {
        resizer.addEventListener("mousedown", function (e) {
            e.preventDefault();
            if (isMaximized()) { return; }
            if (isCollapsed()) { panel.classList.remove("collapsed"); }

            var startY = e.clientY;
            var startH = panel.offsetHeight;
            resizer.classList.add("dragging");
            document.body.style.cursor = "ns-resize";
            document.body.style.userSelect = "none";

            function onMove(ev) {
                setHeight(startH - (ev.clientY - startY), false);
            }
            function onUp() {
                resizer.classList.remove("dragging");
                document.body.style.cursor = "";
                document.body.style.userSelect = "";
                document.removeEventListener("mousemove", onMove);
                document.removeEventListener("mouseup", onUp);
                setHeight(panel.offsetHeight, true);
            }
            document.addEventListener("mousemove", onMove);
            document.addEventListener("mouseup", onUp);
        });

        /* Keyboard resize for accessibility */
        resizer.setAttribute("tabindex", "0");
        resizer.setAttribute("role", "separator");
        resizer.setAttribute("aria-label", "Resize output panel");
        resizer.addEventListener("keydown", function (e) {
            if (e.key === "ArrowUp") { setHeight(panel.offsetHeight + 24, true); e.preventDefault(); }
            if (e.key === "ArrowDown") { setHeight(panel.offsetHeight - 24, true); e.preventDefault(); }
        });
    }

    /* Tab bar shortcuts:
       - while collapsed: ANY click on the strip (tab buttons included) expands
       - while expanded:  tabs switch as usual, empty strip space = collapse
       - control buttons (min/max/clear) are excluded - they self-handle
       - double click on empty strip = toggle maximize                      */
    var CONTROL = "#panel-min-btn, #panel-max-btn, #clear-output-btn";
    var tabs = document.querySelector(".output-tabs");
    if (tabs) {
        tabs.addEventListener("click", function (e) {
            if (e.target.closest(CONTROL)) { return; }
            if (isCollapsed()) { minimize(); return; }
            if (e.target.closest(".otab")) { return; }
            minimize();
        });
        tabs.addEventListener("dblclick", function (e) {
            if (e.target.closest("button")) { return; }
            toggleMaximize();
        });
    }

    /* ---- Keyboard shortcuts: Ctrl+Shift+M maximize, Ctrl+Shift+N minimize ---- */
    document.addEventListener("keydown", function (e) {
        if (!e.ctrlKey || !e.shiftKey) { return; }
        var k = (e.key || "").toLowerCase();
        if (k === "m") { toggleMaximize(); e.preventDefault(); }
        if (k === "n") { minimize(); e.preventDefault(); }
    });

    /* ---- Restore remembered height ---- */
    try {
        var saved = parseInt(localStorage.getItem(KEY) || "", 10);
        if (!isNaN(saved) && saved > MIN) { panel.style.height = Math.min(saved, MAX) + "px"; }
    } catch (e) { /* noop */ }

    window.PANEL = {
        minimize: minimize,
        maximize: maximize,
        restore: unmaximize,
        toggleMaximize: toggleMaximize,
        setHeight: setHeight,
        isMaximized: isMaximized,
        isCollapsed: isCollapsed,
        relayout: relayout
    };
})();
