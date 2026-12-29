// Keep Blueprint evidence separate from source handles accepted by the editor.
let inspectedAsset = null;
// Restrict only edges that Clang connects to a different indexed body.
function refineIncoming(data, row) {
    const graph = data.graph;
    graph.allIncoming ??= graph.incoming;
    graph.incoming = graph.allIncoming.filter(id => {
        const {resolution,clang} = data.rows[id];
        if (resolution !== "static" || !clang) return true;
        if (clang.name !== row.name && clang.name.split("::").pop() !== row.name) return false;
        const body = data.rows.slice(0,data.count).find(item => item.definition && item.path===clang.path &&
            item.start<=clang.start && clang.start<item.end);
        return !body || !row.definition || body===row;
    });
    if (!inspectedAsset) return;
    const parts = row.name.split("::"), name = parts.pop(), owner = parts.pop();
    graph.assets = inspectedAsset.nodes.filter(node => node.function===name &&
        (!owner || !node.owner || node.owner===owner || owner.replace(/^[UAI]/,"")===node.owner ||
         node.node_class==="K2Node_CallParentFunction" || node.node_class==="K2Node_Message"));
}
function linkEvidence(data) {
    byId("comparison").hidden = mode !== "compare";
    const heading = byId("map").querySelector("h2");
    heading.textContent = t(mode === "related" ? "relations" : "graph");
    byId("levels").hidden = mode === "related";
    if (data.graph && inspectedAsset) {
        const name = data.graph.name.split("::").pop();
        data.graph.assets = inspectedAsset.nodes.filter(node => node.function === name);
    }
    if (mode !== "related" || !data.count) return;
    const links = {incoming:[],outgoing:[],name:query.value.trim(),related:true,focus:0};
    const rows = data.rows;
    function connect(side,id,name,kind) {
        if (!name) return;
        links[side].push({id,name,kind});
    }
    rows.forEach((row,id) => {
        if (row.kind === "derived") connect("outgoing",id,row.derived,"derived");
        if (row.bases) connect("incoming",id,row.bases.replace(/^:\s*/,""),"bases");
        if (row.kind === "registration") connect("incoming",id,row.receiver || row.binding,"registration");
        if (row.kind === "event") connect("outgoing",id,row.target || row.operation,"event");
    });
    if (links.incoming.length || links.outgoing.length) data.graph = links;
}
function blueprintNode(reference) {
    const node = el("div",null,"node");
    const view = () => {
        byId("asset").click();
        byId("filter").value = reference.function;
        byId("filter").oninput();
    };
    const name = button(reference.node || reference.function,view,"symbol");
    name.title = reference.owner || reference.function;
    const location = button("BP · "+inspectedAsset.file+" #"+reference.export,view,"location");
    location.title = t("assetNode")+" · "+location.textContent;
    node.append(name,location);
    return node;
}
function explain(row) {
    byId("evidence").hidden = !row;
    if (!row) return;
    const reason = row.stale || sourceError?.message === "changedFile" ? "changedFile" :
        sourceError ? "unverifiedSource" : row.recovered || row.conditions?.length ?
        "syntaxPartial" : row.kind === "call" ? "syntaxEvidence" : "syntaxOk";
    const parts = [row.clang && !sourceError ? t(row.resolution==="static" ? "staticCall" : "dynamicCall") : t(reason),
        row.clang?.name,row.clang?.type,row.origin,row.module,row.kind,row.action,row.target,row.macro,
        ...(row.conditions || []), row.path+":"+row.line];
    byId("reason").textContent = parts.filter(Boolean).join(" · ");
}

const modal = byId("sideBySide"), sides = byId("sides");
let comparisonRequest = 0;
byId("closeSides").onclick = () => modal.close();
modal.onclose = () => comparisonRequest++;
function openSides(title,note) {
    byId("sideTitle").textContent = t(title);
    byId("sideNote").textContent = t(note);
    sides.replaceChildren();
    modal.showModal();
}
function side(title) {
    const container = el("section"), heading = el("h3",title), code = el("pre");
    code.tabIndex = 0;
    container.append(heading,code);
    sides.append(container);
    return {container,heading,code};
}
function lines(source) {
    return source.split("\r\n").flatMap(line => {
        const match = line.match(/^[> ] +(\d+)  (.*)$/);
        return match ? [{line:match[1],text:match[2]}] : [];
    });
}
function renderLine(code,row,sign="") {
    const block = el("div",null,sign ? "difference" : "");
    block.append(el("span",row ? sign+row.line : "","gutter"),document.createTextNode(row?.text || " "));
    code.append(block);
}
// Align unchanged lines with a bounded longest-common-subsequence table over the two excerpts.
function compareLines(left,right,a,b) {
    const matrix = Array.from({length:a.length+1},()=>new Uint16Array(b.length+1));
    for (let i=a.length-1;i>=0;i--) for (let j=b.length-1;j>=0;j--) {
        matrix[i][j] = a[i].text===b[j].text ? 1+matrix[i+1][j+1] : Math.max(matrix[i+1][j],matrix[i][j+1]);
    }
    let i=0,j=0;
    const removed = [], inserted = [];
    function flush() {
        for (let k=0;k<Math.max(removed.length,inserted.length);k++) {
            renderLine(left,removed[k],removed[k] ? "−" : "");
            renderLine(right,inserted[k],inserted[k] ? "+" : "");
        }
        removed.length = inserted.length = 0;
    }
    while (i<a.length || j<b.length) {
        if (a[i] && b[j] && a[i].text===b[j].text) {
            flush();
            renderLine(left,a[i++]);renderLine(right,b[j++]);
        } else if (!b[j] || (a[i] && matrix[i+1][j]>=matrix[i][j+1])) {
            removed.push(a[i++]);
        } else {
            inserted.push(b[j++]);
        }
    }
    flush();
    left.onscroll = () => right.scrollTop = left.scrollTop;
    right.onscroll = () => left.scrollTop = right.scrollTop;
}
byId("comparison").onclick = () => {
    openSides("comparison","diffNote");
    const data = found, split = data.status.boundary;
    const columns = [side(t("before")+" · "+label.value),side(t("after")+" · "+other.value)];
    const selects = columns.map(({container,heading},index) => {
        const select = el("select");
        select.setAttribute("aria-label",heading.textContent);
        data.rows.slice(0,data.count).forEach((row,id) => {
            if ((id<split) === (index===0)) select.add(new Option(signature(row)+" · "+row.path.split("/").pop()+":"+row.line,id));
        });
        container.insertBefore(select,heading.nextSibling);
        select.onchange = refresh;
        return select;
    });
    async function refresh() {
        const current = ++comparisonRequest;
        for (const column of columns) column.code.replaceChildren();
        const excerpts = await Promise.all(selects.map(async (select,index) => {
            if (!select.value) return null;
            try {
                const result = await api("preview",{id:Number(select.value),generation:data.generation});
                return lines(result.source);
            } catch (reason) {
                if (current===comparisonRequest) columns[index].code.textContent = describe(reason);
                return null;
            }
        }));
        if (current !== comparisonRequest) return;
        if (excerpts.every(Boolean)) compareLines(columns[0].code,columns[1].code,...excerpts);
        else columns.forEach(({code},index) => {
            if (excerpts[index]) excerpts[index].forEach(row=>renderLine(code,row));
            else if (!code.textContent) code.textContent=t("unverifiedSource");
        });
    }
    refresh();
};
byId("macroView").onclick = async () => {
    openSides("macroView","macroNote");
    const current = ++comparisonRequest;
    const original = side(t("original")), expanded = side(t("expanded"));
    expanded.code.textContent = t("loadingTree");
    const request = {id:selected,generation:found.generation};
    try {
        const before = await api("preview",request);
        const rows = lines(before.source);
        rows.forEach(row=>renderLine(original.code,row));
        const result = await api("expand",request);
        if (current!==comparisonRequest) return;
        expanded.code.replaceChildren();
        if (result.configuration) byId("sideNote").textContent = t("configuredMacro")+" · "+result.configuration.slice(0,12);
        if (!result.success) byId("sideNote").textContent += " "+t("partialMacro");
        const tokens = new Map(result.lines.map(row=>[Number(row.line),row]));
        for (const row of rows) renderLine(expanded.code,tokens.get(Number(row.line)));
        original.code.onscroll = () => expanded.code.scrollTop = original.code.scrollTop;
        expanded.code.onscroll = () => original.code.scrollTop = expanded.code.scrollTop;
        if (!result.lines.length) expanded.code.textContent = t("noMatches");
    } catch (reason) { expanded.code.textContent = describe(reason); }
};

// Render both formats from the same visible page. Export never embeds executable markup,
// external resources, absolute paths or non-visible source excerpts.
function exportGraph(format) {
    if (!found?.graph || viewport.hidden) return;
    draw();
    const bounds = canvas.getBoundingClientRect();
    const width = Math.ceil(bounds.width/scale), height = Math.ceil(bounds.height/scale);
    const vector = document.createElementNS("http://www.w3.org/2000/svg","svg");
    vector.setAttribute("width",width);
    vector.setAttribute("height",height);
    const bitmap = el("canvas");
    bitmap.width = width*2;
    bitmap.height = height*2;
    const ctx = bitmap.getContext("2d");
    ctx.scale(2,2);
    const color = key => getComputedStyle(canvas).getPropertyValue("--"+key).trim();
    function shape(tag,attributes) {
        const element = document.createElementNS(vector.namespaceURI,tag);
        for (const [key,value] of Object.entries(attributes)) element.setAttribute(key,value);
        vector.append(element);
        return element;
    }
    const background = color("bg-surface");
    shape("rect",{width,height,fill:background});
    ctx.fillStyle = background;
    ctx.fillRect(0,0,width,height);
    ctx.save();
    ctx.scale(1/scale,1/scale);
    for (const edge of byId("edges").children) {
        const stroke = color("accent"), d = edge.getAttribute("d");
        const weight = edge.classList.contains("route") ? 3 : 1.5;
        shape("path",{d,stroke,"stroke-width":weight*scale,fill:"none",transform:"scale("+1/scale+")"});
        ctx.strokeStyle = stroke;
        ctx.lineWidth = weight*scale;
        ctx.stroke(new Path2D(d));
    }
    ctx.restore();
    for (const node of canvas.querySelectorAll(".node")) {
        const rect = node.getBoundingClientRect(), focus = node.parentElement.id==="focus";
        const x=(rect.left-bounds.left)/scale, y=(rect.top-bounds.top)/scale;
        const w=rect.width/scale, h=rect.height/scale;
        const fill=color(focus?"accent-container":"bg-raised"), stroke=color(focus?"accent":"border-strong");
        shape("rect",{x,y,width:w,height:h,rx:8,fill,stroke});
        ctx.beginPath();
        ctx.roundRect(x,y,w,h,8);
        ctx.fillStyle=fill;
        ctx.fill();
        ctx.strokeStyle=stroke;
        ctx.stroke();
        for (const [index,field] of [...node.children].entries()) {
            const size=index ? 12 : 13, family=index ? "sans-serif" : "monospace";
            ctx.font=size+"px "+family;
            const baseline=y+(index ? 38 : 19);
            let value=field.lastChild.textContent;
            if (ctx.measureText(value).width>w-24) {
                value=value.slice(0,Math.ceil(w/4));
                while (value && ctx.measureText(value+"…").width>w-24) value=value.slice(0,-1);
                value+="…";
            }
            ctx.fillStyle=color(index?"text-secondary":"text-primary");
            ctx.fillText(value,x+12,baseline);
            shape("text",{x:x+12,y:baseline,"font-family":family,"font-size":size,fill:ctx.fillStyle}).textContent=value;
        }
    }
    const download = blob => saveGraph(blob, format, graphPage + 1);
    if (format==="svg") download(new Blob([new XMLSerializer().serializeToString(vector)],{type:"image/svg+xml"}));
    else bitmap.toBlob(download,"image/png");
}
for (const format of ["svg","png"]) byId(format).onclick = () => exportGraph(format);
