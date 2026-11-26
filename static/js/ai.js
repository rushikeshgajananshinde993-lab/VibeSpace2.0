/* ai.js - Offline AI Code Watch.
 *
 * Sends the current code to /api/analyze (rule-based offline analyzer),
 * then shows the findings in the "AI Code Watch" output panel, sorted by
 * severity. Clicking a finding jumps the Monaco editor to that line.
 */

(function () {
    "use strict";

    var APP = window.APP;
    var SEV_ORDER = { HIGH: 0, MEDIUM: 1, LOW: 2 };
    var SEV_COLOR = { HIGH: "#f87171", MEDIUM: "#fbbf24", LOW: "#94a3b8" };

    function sw_displayCtrl() {
        // show the AI tab and focus it
        if (window.RUNNER) { window.RUNNER.showAI(); }
    }

    var analyzeBtn = document.getElementById("analyze-btn");
    if (analyzeBtn) {
        analyzeBtn.addEventListener("click", function () {
            var btn = this;
            var oldText = btn.textContent;
            btn.disabled = true;
            btn.textContent = "Scanning...";

            fetch("/api/analyze", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    language: window.VS.language,
                    code: window.VS.getCode(),
                    room_code: APP.roomCode
                })
            })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                render(findings(data));
            })
            .catch(function () { sw_displayCtrl(); render([]); toast("Analyze failed"); })
            .finally(function () { btn.disabled = false; btn.textContent = oldText; });
        });
    }

    function findings(data) {
        if (!data || !data.ok) { return []; }
        return (data.findings || []).slice().sort(function (a, b) {
            return (SEV_ORDER[a.severity] || 9) - (SEV_ORDER[b.severity] || 9);
        });
    }

    function setBadge(n) {
        var b = document.getElementById("ai-badge");
        if (!b) { return; }
        if (n > 0) {
            b.textContent = n;
            b.hidden = false;
        } else {
            b.hidden = true;
        }
    }

    function render(items) {
        sw_displayCtrl();
        setBadge(items.length);
        var box = document.getElementById("ai-output");
        if (!box) { return; }
        box.innerHTML = "";

        var high = items.filter(function (f) { return f.severity === "HIGH"; }).length;
        var med = items.filter(function (f) { return f.severity === "MEDIUM"; }).length;
        var low = items.filter(function (f) { return f.severity === "LOW"; }).length;

        var header = document.createElement("div");
        header.className = "ai-header";
        header.textContent = "Offline AI Code Watch — " + items.length + " finding(s)";
        box.appendChild(header);

        if (items.length) {
            var summary = document.createElement("div");
            summary.className = "ai-summary";
            summary.innerHTML =
                "<span class='sev-high'>" + high + " high</span>" +
                "<span class='sev-med'>" + med + " medium</span>" +
                "<span class='sev-low'>" + low + " low</span>";
            box.appendChild(summary);
        }

        if (!items.length) {
            var ok = document.createElement("p");
            ok.className = "ai-ok";
            ok.textContent = "No obvious issues detected by the rule-based analyzer.";
            box.appendChild(ok);
            return;
        }

        items.forEach(function (f) {
            var card = document.createElement("div");
            card.className = "ai-card";
            card.style.borderLeft = "4px solid " + (SEV_COLOR[f.severity] || "#999");

            var top = document.createElement("div");
            top.className = "ai-card-top";

            var sev = document.createElement("span");
            sev.className = "ai-sev";
            sev.textContent = f.severity;
            sev.style.color = SEV_COLOR[f.severity] || "#999";
            top.appendChild(sev);

            var prob = document.createElement("span");
            prob.className = "ai-prob";
            prob.textContent = f.problem;
            top.appendChild(prob);

            var lineBtn = document.createElement("button");
            lineBtn.className = "btn btn-xs btn-outline";
            lineBtn.textContent = "Line " + f.line;
            lineBtn.style.marginLeft = "auto";
            lineBtn.addEventListener("click", function () {
                if (window.VS) {
                    var editor = window.VS.getEditor();
                    var monaco = window.VS.getMonaco();
                    if (editor && monaco) {
                        editor.revealLineInCenter(f.line);
                        editor.setPosition({ lineNumber: f.line, column: 1 });
                        editor.focus();
                    }
                }
            });
            top.appendChild(lineBtn);
            card.appendChild(top);

            var expl = document.createElement("div");
            expl.className = "ai-expl";
            expl.textContent = f.explanation;
            card.appendChild(expl);

            var rec = document.createElement("div");
            rec.className = "ai-reco";
            rec.textContent = "Fix: " + f.recommendation;
            card.appendChild(rec);

            box.appendChild(card);
        });
    }
})();