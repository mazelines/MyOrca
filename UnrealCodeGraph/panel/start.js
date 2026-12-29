"use strict";

byId("menu").onclick = () => {
    document.body.classList.add("menuOpen");
    byId("menu").setAttribute("aria-expanded", "true");
    byId("collapse").focus();
};
byId("collapse").onclick = closeMenu;
document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !document.querySelector("dialog[open]")) closeMenu();
});
document.addEventListener("pointerdown", e => {
    if (!e.target.closest("aside, dialog, #menu")) closeMenu();
});
byId("setup").oncancel = e => e.preventDefault();
for (const dialog of [byId("copyDialog"),byId("saveDialog")]) {
    dialog.addEventListener("click", e => {
        if (e.target.closest("button")) dialog.close();
    });
}
byId("sync").onclick = async () => {
    show(await api("init"));
    closeMenu();
};
byId("useWorkspace").onclick = async () => {
    try {
        const { path } = await api("workspace");
        byId("source").value = path;
        byId("newLabel").value = path.split(/[\\/]/).filter(Boolean).pop();
        for (const id of ["source","newLabel"]) byId(id).setCustomValidity("");
        byId("sourceHint").textContent = t("trustHint");
    } catch (e) {
        byId("sourceHint").textContent = describe(e);
    }
};

async function preferences() {
    const settings = await window.orca.settings.get();
    locale = settings.language || "ko";
    byId("editor").value = settings.editor || "orca";
    themeState.preference = settings.theme || "system";
    applyTheme();
    markTheme();
    paintLanguage();
}

async function boot() {
    paintLanguage();
    const orca = window.orca;
    // Orca can expose its document API in both frames. Only editor tabs get a document.
    const runtime = await rpc("runtime.status");
    if (runtime.surface === "editor") {
        editorDocument = orca.document;
        if (editorDocument?.session) await editorDocument.session();
        else await editorDocument.get();
    }
    orca.on("theme", applyTheme);
    orca.settings.onDidChange(preferences);
    orca.plugin.on("index.changed", data => {
        if (data.database === activeDatabase && data.owner !== ownerId) byId("sync").classList.add("changed");
    });
    await preferences();
    await transport.start(false, runtime);
}
boot().catch(error);
