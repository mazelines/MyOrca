"use strict";
const byId = id => document.getElementById(id);
const modes = ["declarations","calls","related","compare"];
const language = byId("language");
let locale = "ko";
let entries = [], graphPage = 0, lastError, sourceError, searching = false, initialized = false;

function t(key, values = {}) {
    const template = messages[key]?.[locale] ?? messages[key]?.en ?? key;
    return template.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ""));
}
function describe(reason) {
    const key = reason?.message;
    if (key === "preference" || key?.startsWith("preference:")) return t("preference");
    if (Object.hasOwn(messages, key)) return t(key);
    return t(reason?.operation === "blueprint" ? "invalidAsset" : "failure", {details:key || String(reason)});
}
function statusText(status) {
    if (status.kind !== "compare") return t(status.kind) + (status.calls ? t("spelling") : "");
    if (!status.changes) return t("uncertain");
    const fields = status.changes.map(field => t(field)).join(locale === "ja" ? "、" : ", ");
    return fields ? t("changed", {fields}) : t("same");
}
function paintLanguage() {
    document.documentElement.lang = language.value = locale;
    for (const item of document.querySelectorAll("[data-text]")) item.textContent = t(item.dataset.text);
    for (const item of document.querySelectorAll("[data-aria]")) item.setAttribute("aria-label",t(item.dataset.aria));
    for (const item of document.querySelectorAll("[data-placeholder]")) item.placeholder = t(item.dataset.placeholder);
    paintIcons();
    choose(mode);
    recent(entries);
    const comparison = other.value;
    workspace();
    other.value = comparison;
    if (!initialized) byId("intro").textContent = t("loading");
    byId("fold").textContent = t(byId("graph").hidden ? "expand" : "fold");
    if (found) {
        for (const entry of document.querySelectorAll("#list .entry")) {
            const row = found.rows[entry.dataset.id];
            if (row.kind === "function") entry.firstElementChild.textContent = t(row.definition ? "definition" : "decl");
        }
        describeMatches(found);
        linkEvidence(found);
        explain(found.rows[selected]);
        if (!byId("tree").hidden && found.graph && !found.graph.related) levels(true);
        if (found.graph) graph(found.graph, graphPage);
        if (!found.rows[selected]) {
            byId("file").textContent = t("file");
            byId("code").textContent = t("noSource");
        } else if (sourceError) byId("code").textContent = describe(sourceError);
    }
    if (searching) byId("status").textContent = t("searching");
    if (lastError) error(lastError);
    for (const field of document.querySelectorAll("input[required]")) field.setCustomValidity("");
}
function markTheme() {
    for (const item of byId("themes").children) {
        item.setAttribute("aria-pressed", item.value === themeState.preference);
    }
}
markTheme();
for (const item of byId("themes").children) {
    item.onclick = async () => {
        themeState.preference = item.value;
        applyTheme();
        markTheme();
        await api("theme", {theme:item.value});
    };
}

language.onchange = async () => {
    locale = language.value;
    paintLanguage();
    await api("language", {language:locale});
};
for (const input of document.querySelectorAll("input[required]")) {
    input.oninvalid = () => input.setCustomValidity(t("required"));
    input.addEventListener("input", () => input.setCustomValidity(""));
}

const query = byId("query"), label = byId("label"), other = byId("other");
let roots = [], mode = "declarations", found, selected, requestId = 0, previewId = 0;
let timer;

function el(tag, text, className) {
    const item = document.createElement(tag);
    if (text != null) item.textContent = text;
    if (className) item.className = className;
    return item;
}
function button(text, action, className) {
    const item = el("button", text, className);
    item.type = "button";
    item.onclick = action;
    return item;
}
function error(reason) {
    lastError = reason;
    byId("notice").hidden = !reason;
    const notice = byId("notice");
    notice.textContent = reason ? t("scanFailure") + " " + describe(reason) : "";
    if (["restart","invalidRuntime"].includes(reason?.message)) {
        notice.append(button(t("reconnect"), () => transport.start()));
    } else if (reason?.operation === "search" && query.value.trim()) {
        notice.append(button(t("retry"), search));
    } else if (reason && reason.operation !== "blueprint" && !reason.operation) {
        notice.append(button(t("add"), () => byId("add").click()));
    }
}
window.onunhandledrejection = event => error(event.reason);
async function api(op, args = {}) {
    const data = await transport.request({op, locale, ...args});
    if (data.error) throw Object.assign(Error(data.error), {operation:op});
    return data;
}
function updateQuery() {
    byId("clearQuery").hidden = !query.value;
    resetView();
    if (query.value.trim()) byId("status").textContent = t("pending");
}

function clearQuery() {
    query.setCustomValidity("");
    query.value = "";
    updateQuery();
    query.focus();
}

byId("skip").onclick = () => query.focus();
byId("clearQuery").onclick = clearQuery;
query.addEventListener("input", updateQuery);
query.addEventListener("keydown", event => {
    if (event.key === "Escape" && !event.isComposing && query.value) clearQuery();
});

function recent(items) {
    entries = items;
    if (!items.length) {
        byId("history").replaceChildren(el("p", t("noHistory"), "empty"));
        return;
    }
    byId("history").replaceChildren(...entries.map(entry => {
        const item = button(entry.name, () => {
            label.value = entry.label;
            reset();
            other.value = entry.other;
            query.setCustomValidity("");
            query.value = entry.name;
            query.focus();
            choose(entry.mode);
            search();
        }, "recent");
        item.title = entry.name;
        item.append(el("small", entry.label + "  ·  " + t(entry.mode)));
        return item;
    }));
}
function choose(key) {
    const restoreFocus = byId("modes").contains(document.activeElement);
    mode = key;
    byId("modes").replaceChildren(...modes.map(id =>
        button(t(id), () => {
            choose(id);
            if (query.value.trim() && (id !== "compare" || other.value)) search();
            else resetView();
        }, id === key ? "active" : "")));
    for (const tab of byId("modes").children) tab.setAttribute("aria-pressed", tab.classList.contains("active"));
    if (restoreFocus) byId("modes").querySelector(".active").focus();
    other.hidden = key !== "compare";
}
function resetView() {
    transport.remember(false);
    searching = false;
    requestId++;
    previewId++;
    found = selected = null;
    byId("results").hidden = true;
    byId("welcome").hidden = false;
    byId("status").textContent = "";
    error("");
}
function reset() {
    resetView();
    workspace();
}
function workspace() {
    const root = roots.find(item => item.label === label.value);
    byId("stats").textContent = root ? t("stats",{files:root.files.toLocaleString(locale),units:root.units.toLocaleString(locale)}) : t("empty");
    byId("stats").title = root?.root || "";
    byId("manage").disabled = byId("refresh").disabled = !root;
    if (byId("recentDb").options.length) byId("recentDb").options[0].textContent = t("recentDb");
    other.replaceChildren(...roots.filter(item => item !== root).map(item => new Option(item.label)));
    byId("intro").textContent = root ? t("start") : t("intro");
    byId("tip").textContent = root ? t("tip") : t("guide");
    const suggestions = root?.root?.endsWith("/Movement.cpp") ? ["SimulateMovement","TickComponent","ReplayInput"] : ["BeginPlay","Tick","SButton::FArguments::Text"];
    byId("samples").replaceChildren(...(root ? suggestions.map(name =>
        button(name, () => jump(name))) : [button(t("add"), () => byId("add").click(), "primary"), button(t("sample"), trySample)]));
}
let sampleLabel;
async function trySample() {
    const result = await api("sample");
    if (!result.path) {
        byId("add").click();
        return;
    }
    sampleLabel = "Movement";
    byId("newLabel").value = sampleLabel;
    byId("source").value = result.path;
    await index("index");
}

function show(data) {
    if (data.progress != null) {
        if (!byId("busy").open) {
            startedIndex = Date.now();
            byId("busy").showModal();
        }
        const {phase,done,total} = data.progress;
        const bar = byId("busy").querySelector("progress");
        if (total) {bar.max = total; bar.value = done;}
        else bar.removeAttribute("value");
        byId("progress").textContent = t(phase) + (total ? "  " + done.toLocaleString(locale) + " / " + total.toLocaleString(locale) : "");
        return;
    }
    if (!data.labels) return;
    initialized = true;
    byId("busy").close();
    byId("workspace").textContent = byId("workspace").title = data.database;
    transport.workspace(data);
    const previous = data.selected || label.value;
    roots = data.labels;
    loadWorkspace(data);
    label.replaceChildren(...roots.map(item => new Option(item.label)));
    if (roots.some(item => item.label === previous)) label.value = previous;
    recent(data.history);
    reset();
    if (sampleLabel && label.value === sampleLabel) jump("SimulateMovement");
    sampleLabel = null;
}
async function jump(name) {
    query.setCustomValidity("");
    query.value = name.split(/->|\./).pop();
    choose("declarations");
    await search();
    if (document.activeElement === document.body) query.focus();
}
function signature(row) {
    if (row.kind !== "function") return row.name;
    return [row.return, row.name + (row.parameters || ""), row.qualifiers].filter(Boolean).join(" ");
}

function selectMatch(id) {
    const row = found.rows[id];
    if (found.graph?.related) {
        found.graph.focus = id;
        graph(found.graph);
    } else if (found.graph) {
        byId("map").hidden = row.kind !== "function";
        if (row.kind === "function") {
            Object.assign(found.graph, {focus:id, name:row.name, outgoing:found.graph.byDefinition[id] || []});
            refineIncoming(found, row);
            graph(found.graph);
            levels(!byId("tree").hidden);
        }
    }
    return preview(id);
}

async function search(preferred = null) {
    closeMenu();
    previewId++;
    byId("clearQuery").hidden = !query.value;
    const current = ++requestId;
    error("");
    startedSearch = Date.now();
    searching = true;
    byId("results").hidden = true;
    byId("status").textContent = t("searching");
    const data = await api("search", {name:query.value.trim(),label:label.value,mode,other:other.value})
        .catch(reason => {
            if (current !== requestId) return;
            resetView();
            throw reason;
        })
        .finally(() => {if (current === requestId) searching = false;});
    if (current !== requestId) return;
    found = data;
    selected = null;
    found.lookup = {name:query.value.trim(),mode};
    linkEvidence(data);
    rememberView();
    transport.remember(true);
    partners.clear();
    lookups.clear();
    levels(false);
    canvas.style.width = "";
    canvas.style.zoom = scale = 1;
    byId("zoomReset").textContent = "100%";
    recent(data.history);
    byId("welcome").hidden = true;
    byId("results").hidden = false;
    byId("list").replaceChildren(...data.rows.slice(0,data.count).map((row,id) => {
        const item = button(signature(row), () => selectMatch(id), "entry");
        item.title = signature(row) + "\n" + row.path;
        if (row.kind === "function") item.append(el("small", t(row.definition ? "definition" : "decl")));
        item.dataset.id = id;
        item.append(el("small", row.origin + "  ·  " + row.path.split("/").pop() + ":" + row.line));
        return item;
    }));
    describeMatches(data);
    byId("map").hidden = !data.graph;
    if (preferred?.hash) {
        const matches = data.rows.map((row,id) => ({row,id})).filter(({row}) =>
            row.origin===preferred.origin && row.name===preferred.name && row.kind===preferred.kind &&
            row.hash===preferred.hash && row.line===preferred.line && row.column===preferred.column &&
            (!preferred.configuration || row.clang?.configuration===preferred.configuration) &&
            row.path===preferred.path && !row.stale);
        if (matches.length!==1) {
            await preview(undefined);
            error(Error("changedResults"));

            return;
        }
        const id = matches[0].id;
        if (id<data.count) await selectMatch(id);
        else await preview(id);
    } else if (data.count) await selectMatch(data.graph?.focus ?? 0);
    else await preview(undefined);
}
function describeMatches(data) {
    if (!data.count) byId("list").replaceChildren(el("p", t("noMatches")+" "+t("emptyTip"), "empty"));
    const status = byId("status");
    status.textContent = statusText(data.status);
    status.prepend(el("span", t("matchesFound",{count:data.count}) + " · ", "srOnly"));
    byId("count").textContent = t("count", {count:data.count});
}
function graph(data, page = 0) {
    const size = matchMedia("(max-width: 580px)").matches ? 2 : 6;
    const incoming = [...(data.assets || []),...data.incoming];
    const pages = Math.max(1,Math.ceil(Math.max(incoming.length, data.outgoing.length) / size));
    graphPage = page = Math.min(page, pages - 1);
    byId("pager").hidden = pages < 2;
    byId("page").textContent = (page + 1) + " / " + pages;
    byId("prev").disabled = page === 0;
    byId("next").disabled = page + 1 >= pages;
    byId("prev").onclick = () => graph(data, page - 1);
    byId("next").onclick = () => graph(data, page + 1);
    byId("graph").scrollTop = 0;
    centerGraph();
    const focusRow = found.rows[data.focus];
    byId("warning").textContent = t(!focusRow.definition ? "declOnly" : found.count > 1 ? "ambiguous" : "warning") + (data.limited || found.status.kind === "truncated" ? t("limited") : "");
    if (data.related) byId("warning").textContent = t("syntaxEvidence");
    if (data.assets?.length) byId("warning").textContent += " · "+t("assetNode");
    for (const key of ["incoming","focus","outgoing"]) {
        const ids = key === "focus" ? [data.focus]
            : (key === "incoming" ? incoming : data[key]).slice(page * size, (page + 1) * size);
        const container = byId(key);
        container.replaceChildren();
        if (!ids.length) container.append(el("small", t(data.related ? "emptyRel" : data[key].length ? "previousOnly" : key === "incoming" ? "noIncoming" : "noOutgoing")));
        for (const edge of ids) {
            if (edge?.function) {
                container.append(blueprintNode(edge));
                continue;
            }
            const id = edge.id ?? edge;
            const title = t(edge.kind || key);
            const row = found.rows[id];
            const name = edge.name || (key === "focus" ? data.name : key === "incoming" ? row.caller : row.clang?.name || row.name);
            const node = el("div",null,"node");
            const focus = key === "focus";
            const symbol = button(focus && !data.related && found.count > 1 ? signature(row) : name, focus ? () => preview(id) : () => jump(name), "symbol");
            symbol.title = focus ? signature(row) : t("jump",{name});
            symbol.setAttribute("aria-label", symbol.title);
            if (!focus) {
                const reveal = () => tooltip(symbol,name);
                symbol.addEventListener("pointerenter",reveal,{once:true});
                symbol.addEventListener("focus",reveal,{once:true});
            }
            symbol.disabled = focus && !row;
            const badge = el("span",data.related ? "↔" : "f","badge");
            badge.setAttribute("aria-hidden","true");
            symbol.prepend(badge);
            const location = row ? row.path.split(/[\\/]/).pop() + ":" + row.line : "";
            const certainty = row?.kind === "call" ? t(row.resolution === "static" ? "staticCall" :
                row.resolution === "unresolved" ? "unresolvedCall" : "possibleCall") : title;
            const meta = button(certainty + (location ? " · " + location : ""), () => preview(id), "location");
            meta.title = row ? t("previewLocation",{location}) : title;
            meta.setAttribute("aria-label", title + " · " + name + (row ? " · " + meta.title : ""));
            meta.disabled = !row;
            if (row) {
                meta.dataset.id = id;
                meta.classList.toggle("active", id === selected);
                meta.setAttribute("aria-current", String(id === selected));
            }
            node.append(symbol,meta);
            container.append(node);
        }
    }
    requestAnimationFrame(draw);
}
// Reveal the selected column on narrow screens without scrolling the page or stealing focus.
function centerGraph() {
    const graph = byId("graph");
    if (!graph.contains(document.activeElement)) {
        graph.scrollLeft = (graph.scrollWidth - graph.clientWidth) / 2;
    }
}
new ResizeObserver(centerGraph).observe(byId("graph"));
matchMedia("(max-width: 580px)").addEventListener("change", () => {
    if (found?.graph) graph(found.graph, graphPage);
});

function draw() {
    const canvas = byId("canvas").getBoundingClientRect();
    if (!canvas.width) return;
    const svg = byId("edges");
    svg.setAttribute("viewBox","0 0 "+canvas.width+" "+canvas.height);
    svg.replaceChildren();
    const center = document.querySelector("#focus .node")?.getBoundingClientRect();
    if (!center) return;
    for (const node of document.querySelectorAll("#incoming .node,#outgoing .node")) {
        const rect = node.getBoundingClientRect();
        const curve = document.createElementNS(svg.namespaceURI,"path");
        const [a,b] = node.parentElement.id === "incoming" ? [rect,center] : [center,rect];
        if (matchMedia("(max-width: 580px)").matches) {
            const x = a.left + a.width/2 - canvas.left, y = a.bottom - canvas.top;
            const end = b.left + b.width/2 - canvas.left, bottom = b.top - canvas.top - 2;
            const mid = (y+bottom)/2;
            curve.setAttribute("d","M"+x+" "+y+" C"+x+" "+mid+" "+end+" "+mid+" "+end+" "+bottom+" m-4 -5 l4 5 4 -5");
        } else {
            const start = a.right-canvas.left, end = b.left-canvas.left;
            const from = a.top+a.height/2-canvas.top, to = b.top+b.height/2-canvas.top;
            const mid = (start+end)/2;
            curve.setAttribute("d","M"+start+" "+from+" C"+mid+" "+from+" "+mid+" "+to+" "+(end-2)+" "+to+" m-6 -4 l6 4 -6 4");
        }
        curve.classList.add("connected");
        curve.classList.toggle("route",!!node.querySelector(".location.active"));
        svg.append(curve);
    }
}
new ResizeObserver(draw).observe(byId("canvas"));
// Highlight the displayed excerpt only. Source text must never become HTML.
const keywords = new Set((
    "alignas auto bool break case catch char class constexpr const consteval constinit continue decltype default " +
    "delete do double else enum explicit extern false float for friend if inline int long mutable namespace new " +
    "noexcept nullptr operator override private protected public return short signed sizeof static static_cast " +
    "struct switch template this throw true try typedef typename union unsigned using virtual void volatile while"
).split(" "));

function highlight(block, line, comment) {
    const tokens = /\/\/.*|\/\*.*?(?:\*\/|$)|"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|#\s*\w+|(?:0x[\da-f]+|0b[01]+|(?:\d[\d']*\.?\d*|\.\d+)(?:e[+-]?\d+)?)[ful]*|[\p{L}_][\p{L}\p{N}_]*|\s+|./giuy;
    if (comment) {
        const end = line.indexOf("*/");
        block.append(el("span", end < 0 ? line : line.slice(0, end + 2), "comment"));
        if (end < 0) return true;
        tokens.lastIndex = end + 2;
    }
    let match;
    while ((match = tokens.exec(line))) {
        const value = match[0];
        let kind;
        if (value.startsWith("/*") || value.startsWith("//")) kind = "comment";
        else if (/^["']/.test(value)) kind = "string";
        else if (/^\.?\d/.test(value)) kind = "number";
        else if (keywords.has(value)) kind = "keyword";
        else if (value === "TCHAR") kind = "type";
        else if (/^#|^[A-Z][A-Z0-9_]+$/.test(value)) kind = "macro";
        else if (/^[\p{L}_]/u.test(value)) {
            if (/^\s*\(/.test(line.slice(tokens.lastIndex))) kind = "function";
            else if (/^[AFIETUS][A-Z]|^(?:u?int(?:8|16|32|64)|size_t)$/.test(value) || line.startsWith("::", tokens.lastIndex)) kind = "type";
        } else if (value.trim()) kind = "punct";
        const target = query.value.trim().split(/::|->|\./).pop();
        if (kind === "function") {
            const link = button(value, () => jump(value), "function");
            link.title = t("hintSymbol");
            link.classList.toggle("match", value === target);
            block.append(link);
        } else if (value === target && value.trim()) block.append(el("mark",value,"match"));
        else block.append(kind ? el("span", value, kind) : document.createTextNode(value));
        if (value.startsWith("/*") && !value.slice(2).endsWith("*/")) return true;
    }
    return false;
}

async function preview(id, context = 12) {
    excerptSize = context;
    const current = ++previewId;
    const row = found.rows[id], code = byId("code");
    selected = id;
    sourceError = null;
    explain(row);
    byId("macroView").disabled = !row;
    document.querySelectorAll("[data-id]").forEach(item => {
        const active = Number(item.dataset.id) === id;
        item.classList.toggle("active", active);
        item.setAttribute("aria-current", String(active));
    });
    byId("file").textContent = row ? row.path.split("/").pop() + "  ·  L" + row.line : t("file");
    byId("path").textContent = byId("path").title = row?.path || "";
    byId("copy").disabled = !row;
    byId("open").disabled = true;
    byId("copyCode").disabled = byId("pair").disabled = byId("more").disabled = true;
    requestAnimationFrame(draw);
    code.replaceChildren();
    if (!row) {code.textContent = t("noSource");return;}
    const result = await api("preview",{generation:found.generation,id,context}).catch(reason => ({error:reason}));
    if (current !== previewId) return;
    if (result.error) {
        sourceError = result.error;
        explain(row);
        byId("macroView").disabled = true;
        code.textContent = describe(sourceError);
        if (sourceError.message === "changedFile") code.append(button(t("rebuild"), () => index("refresh")));
        return;
    }
    byId("open").disabled = byId("copyCode").disabled = byId("pair").disabled = false;
    byId("more").disabled = context >= 600;
    code.dataset.source = result.source.replace(/^[> ] +\d+  /gm,"");
    let comment = false;
    for (const line of result.source.split("\r\n")) {
        const match = line.match(/^([> ]) +(\d+)  (.*)$/);
        if (!match) continue;
        const block = el("div",null,match[1] === ">" ? "target" : "");
        block.append(el("span",match[2],"gutter"));
        comment = highlight(block, match[3], comment);
        code.append(block);
    }
    const target = code.querySelector(".target");
    if (target) {
        const offset = target.getBoundingClientRect().top - code.getBoundingClientRect().top;
        code.scrollTop += offset - 4 * target.offsetHeight;
    }
    code.scrollLeft = 0;
    transport.remember(true);
}
async function heartbeat() {
    clearTimeout(timer);
    if (byId("setup").open) return;
    try {show(await api("poll"));}
    catch (reason) {
        byId("busy").close();
        error(reason);
        if (reason.message === "restart") return;
    }
    clearTimeout(timer);
    timer = setTimeout(heartbeat,byId("busy").open ? 400 : 15000);
}
async function index(op) {
    error("");
    closeMenu();
    show(await api(op,{label:op === "index" ? byId("newLabel").value : label.value,path:byId("source").value}));
    clearTimeout(timer);
    heartbeat();
}
label.onchange = reset;
other.onchange = () => query.value && search();
// Isolated editor frames can block form submission before the submit event.
function bindForm(id, action) {
    const form = byId(id);
    const submit = form.querySelector("button.primary");
    submit.type = "button";
    submit.onclick = () => { if (form.reportValidity()) action(); };
    form.onsubmit = event => event.preventDefault();
    form.addEventListener("keydown", event => {
        if (event.target.tagName === "INPUT" && event.key === "Enter" && !event.isComposing && !event.ctrlKey) {
            event.preventDefault();
            submit.click();
        }
    });
}
bindForm("search", () => search());
byId("clear").onclick = async () => {await api("clear");recent([]);};
byId("db").onclick = async () => show(await api("database"));
byId("asset").onclick = () => {
    updateAsset();
    byId("blueprint").showModal();
};
byId("dismiss").onclick = () => byId("blueprint").close();
byId("browse").onclick = async () => {
    const {path} = await api("asset");
    if (path) {
        byId("assetPath").setCustomValidity("");
        byId("assetPath").value = path;
        byId("inspect").querySelector("button.primary").click();
    }
};
let assetRequest = 0, updateAsset = () => {};
byId("assetPath").oninput = () => {
    assetRequest++;
    inspectedAsset = null;
    if (found?.graph) {found.graph.assets = [];graph(found.graph); }
    updateAsset = () => {};
    byId("nodes").replaceChildren();
    byId("filter").hidden = true;
    byId("summary").textContent = "";
};
bindForm("inspect", async () => {
    byId("assetPath").oninput();
    const current = assetRequest;
    const summary = byId("summary"), filter = byId("filter");
    summary.textContent = t("loadingAsset");
    try {
        const data = await api("blueprint", {path:byId("assetPath").value});
        if (current !== assetRequest) return;
        inspectedAsset = {file:byId("assetPath").value.split(/[\\/]/).pop(),nodes:data.call_nodes};
        if (found?.graph) {linkEvidence(found);graph(found.graph);}
        updateAsset = () => {
            summary.textContent = t("assetSummary",{nodes:data.call_nodes.length,skipped:data.skipped.length})
                + (label.value ? t("assetTip") : "");
            filter.oninput();
        };
        filter.hidden = !data.call_nodes.length;
        filter.value = "";
        filter.oninput = () => {
            const matches = data.call_nodes.filter(row => row.function.toLowerCase().includes(filter.value.toLowerCase()));
            byId("nodes").replaceChildren(...matches.slice(0,500).map(row => {
                const item = button(row.function, () => {
                    byId("blueprint").close();
                    jump(row.function);
                }, "entry");
                item.disabled = !label.value;
                item.append(el("small", (row.owner || (row.self_context ? "Self" : t("owner"))) + "  ·  " + row.node + "  ·  #" + row.export));
                return item;
            }));
            if (matches.length > 500) byId("nodes").append(el("small",t("limitNodes")));
        };
        updateAsset();
    } catch (reason) {
        if (current === assetRequest) {
            updateAsset = () => {summary.textContent = describe(reason);};
            updateAsset();
        }
    }
});
byId("open").onclick = () => api("editor",{generation:found.generation,id:selected,editor:byId("editor").value});
byId("copy").onclick = async () => {
    if (!await copyText(found.rows[selected].path)) return;
    byId("copy").textContent = t("copied");
    setTimeout(() => byId("copy").textContent = t("copy"),1400);
};
byId("add").onclick = () => {
    byId("sourceHint").textContent = t("trustHint");
    byId("dialog").showModal();
};
byId("back").onclick = () => byId("dialog").close();
byId("pick").onclick = async () => {
    const {path} = await api("source");
    if (path) {
        byId("source").setCustomValidity("");
        byId("newLabel").setCustomValidity("");
        byId("source").value = path;
        byId("newLabel").value = path.split(/[\\/]/).pop().replace(/\.[^.]+$/,"");
    }
};
byId("refresh").onclick = () => index("refresh");
bindForm("create", () => {byId("dialog").close();index("index");});
byId("busy").oncancel = event => event.preventDefault();
byId("cancel").onclick = async () => {
    try { show(await api("cancel")); }
    catch (e) { byId("busy").close(); error(e); }
};
byId("fold").onclick = () => {
    const graph = byId("graph");
    graph.hidden = !graph.hidden;
    byId("fold").setAttribute("aria-expanded", String(!graph.hidden));
    byId("fold").textContent = graph.hidden ? t("expand") : t("fold");
};
document.onpointerdown = () => document.body.classList.add("pointer");
document.onkeydown = event => {
    document.body.classList.remove("pointer");
    if (event.isComposing || document.querySelector("dialog[open]")) return;
    if (event.altKey && ["ArrowLeft","ArrowRight"].includes(event.key)) {
        event.preventDefault();
        navigate(event.key === "ArrowLeft" ? -1 : 1);
    }
    if (event.key === "?" && !event.target.matches("input,select,textarea")) byId("keys").click();
    if (event.key === "F3" && found?.count) {
        event.preventDefault();
        const id = ((selected < found.count ? selected : 0) + (event.shiftKey ? -1 : 1) + found.count) % found.count;
        selectMatch(id);
        byId("list").children[id].focus();
    }
    if (event.ctrlKey && event.key === "Enter" && found && !byId("open").disabled) {
        event.preventDefault();
        byId("open").click();
    }
    if (event.ctrlKey && event.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        query.focus();
        query.select();
    }
};
