"use strict";

const themeState = document.documentElement.dataset;
function applyTheme() {
    const root = document.documentElement;
    const dark = root.classList.contains("dark") ||
        (!root.classList.contains("light") && matchMedia("(prefers-color-scheme: dark)").matches);
    themeState.theme = !themeState.preference || themeState.preference === "system"
        ? (dark ? "dark" : "light") : themeState.preference;
}
applyTheme();

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const area = byId("manualText");
        area.value = text;
        byId("copyDialog").showModal();
        area.focus();
        area.select();
        if (!document.execCommand("copy")) return false;
        byId("copyDialog").close();
        return true;
    }
}

async function saveGraph(blob, format, page) {
    const options = {
        suggestedName: "UnrealCodeGraph-" + page + "." + format,
        mimeType: blob.type, data: await blob.arrayBuffer()
    };
    if (!window.orca.files) throw Error("This Orca host does not support files.saveAs");
    try {
        await window.orca.files.saveAs(options);
    } catch {
        // PNG conversion can outlive Orca's user gesture. Ask for a fresh click.
        byId("saveFile").onclick = () => window.orca.files.saveAs(options).catch(error);
        byId("saveDialog").showModal();
    }
}

function closeMenu() {
    document.body.classList.remove("menuOpen");
    byId("menu").setAttribute("aria-expanded", "false");
}

function rpc(name, input) {
    return window.orca.plugin.request(name, input, { timeoutMs: 30000 });
}

async function request(command) {
    if (command.op === "theme" || command.op === "language") {
        await window.orca.settings.set(command.op, command[command.op]);
        return {};
    }
    if (["blueprint", "index"].includes(command.op)) {
        command.path = command.path.trim().replace(/^"(.*)"$/, "$1");
    }
    let reply = await rpc("graph.request", command);
    const decoder = new TextDecoder();
    let json = "";
    while (true) {
        if (reply.data) return reply.data;
        if (reply.part) {
            const bytes = Uint8Array.from(atob(reply.part), c => c.charCodeAt(0));
            json += decoder.decode(bytes, { stream: !!reply.ticket });
        }
        if (!reply.ticket) return JSON.parse(json);
        reply = await rpc("graph.read", { ticket: reply.ticket });
    }
}

let activeDatabase = "", ownerId, restoring = false, connecting = false, editorDocument;

function remember(submitted) {
    if (restoring || !initialized || !editorDocument?.setViewState) return;
    const item = submitted && found?.rows[selected];
    const state = {
        db: activeDatabase, label: label.value, other: other.value, mode, query: query.value,
        submitted, selection: item?.hash && item.kind ? {
            name: item.name, hash: item.hash, line: item.line, column: item.column,
            origin: item.origin, path: item.path, kind: item.kind
        } : null
    };
    if (JSON.stringify(state).length <= 16384) editorDocument.setViewState(state);
}

async function restore(data, view) {
    if (view?.db && view.db !== data.database && data.recent?.includes(view.db)) {
        data = await api("recent", { database: view.db });
    }
    show(data);
    if (!view || view.db !== activeDatabase || !roots.some(item => item.label === view.label)) return;
    label.value = view.label;
    reset();
    if (view.other) other.value = view.other;
    choose(modes.includes(view.mode) ? view.mode : "declarations");
    query.value = view.query || "";
    byId("clearQuery").hidden = !query.value;
    if (view.submitted && query.value && (mode !== "compare" || other.value)) await search(view.selection);
}

async function start(install = false, initialState = null) {
    if (connecting) return;
    connecting = restoring = true;
    clearTimeout(timer);
    const dialog = byId("setup"), action = byId("install"), progress = byId("installProgress");
    if (!dialog.open) dialog.showModal();
    action.hidden = byId("offlineInfo").hidden = true;
    progress.hidden = false;
    progress.removeAttribute("value");
    byId("setupError").textContent = "";
    byId("phase").textContent = t("connect");
    try {
        let state = initialState || await rpc(install ? "runtime.setup" : "runtime.status");
        byId("version").textContent = "v" + state.version + " · Windows x64";
        while (["verify","download","extract"].includes(state.phase)) {
            byId("phase").textContent = t(state.phase);
            if (state.bytes) progress.value = state.bytes;
            else progress.removeAttribute("value");
            await new Promise(done => setTimeout(done, 400));
            state = await rpc("runtime.status");
        }
        if (state.phase !== "ready") {
            const unsupported = state.phase === "unsupported";
            byId("phase").textContent = t(unsupported ? "unsupported" : "setupIntro");
            progress.hidden = true;
            byId("offlineInfo").hidden = action.hidden = unsupported;
            byId("offlinePath").textContent = state.offline;
            byId("setupError").textContent = state.error || "";
            action.textContent = t("install") + " · 30.5 MiB";
            action.onclick = () => start(true);
            return;
        }
        byId("phase").textContent = t("connect");
        const data = await api("init");
        dialog.close();
        await restore(data, editorDocument?.getViewState?.());
        heartbeat();
    } catch (e) {
        if (!dialog.open) {
            error(e);
            heartbeat();
            return;
        }
        action.hidden = false;
        progress.hidden = true;
        byId("setupError").textContent = describe(e);
        action.textContent = t("reconnect");
        action.onclick = () => start();
    } finally {
        connecting = restoring = false;
    }
}

const transport = {
    start, request, remember,
    workspace(data) {
        if (activeDatabase && data.database !== activeDatabase) {
            query.value = "";
            inspectedAsset = null;
            byId("assetPath").value = "";
            byId("assetPath").oninput();
        }
        activeDatabase = data.database;
        ownerId = data.view;
        byId("sharing").dataset.text = data.shared ? "shared" : "privateDb";
        byId("sharing").textContent = t(byId("sharing").dataset.text);
        byId("sync").classList.remove("changed");
    }
};
