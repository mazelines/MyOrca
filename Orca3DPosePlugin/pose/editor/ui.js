export const ui=`<style>
*{box-sizing:border-box}body{margin:0;background:#151c28;color:#e3ebf5;font:12px system-ui;display:grid;grid-template-rows:auto minmax(0,1fr) auto;height:100vh}
header,footer,.row{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
header,footer{padding:10px 12px}strong{letter-spacing:.14em;color:#73dfca;margin-right:6px}
section{display:grid;grid-template-columns:minmax(0,1fr) 230px;min-height:0}
aside{overflow:auto;padding:12px;background:#1b2533;border-left:1px solid #344153}
button,select,input{font:inherit;border:1px solid #39495d;color:#e3ebf5;background:#263344;border-radius:6px;padding:6px;min-width:0}
button{cursor:pointer}button:hover{border-color:#72d7c5}button.active,#import{color:#13232c;background:#77e3d0}
:disabled{opacity:.45;cursor:default}select{width:100%;text-overflow:ellipsis}header select{width:125px}
h3{font-size:12px;margin:14px 0 8px;color:#a6bed2}h3:first-child{margin-top:0}
main{position:relative;min-height:0}canvas{position:absolute;width:100%;height:100%;touch-action:none;cursor:grab}
#overlay{pointer-events:none}#notice{color:#ffcf83;overflow-wrap:anywhere}
footer,small{color:#9eb4ca}#status{margin-right:auto}
.row>*{flex:1}label{display:flex;align-items:center;gap:5px;margin-top:5px}
label input{flex:1;width:100%;accent-color:#67dac5}output{width:38px;text-align:right}#tools{display:grid;gap:6px}
@media(max-width:630px){section{grid-template-columns:1fr;grid-template-rows:minmax(0,1fr) min(38vh,300px)}aside{border-top:1px solid #344153}header{padding:7px}footer{padding:6px}}
</style>
<header><strong>POSE</strong><button id="import">FBX 등록</button><input id="file" type="file" accept=".fbx" hidden>
<select id="library" aria-label="마네킹 목록"></select><button id="add">＋ 추가</button>
<small id="status"></small><button id="undo">↶</button><button id="redo">↷</button>
<button id="focus">선택 보기</button><button id="reset">시점 초기화</button><button id="png">PNG 저장</button></header>
<section><main></main><aside>
<h3>장면 개체</h3><div id="tools">
<select id="actors" aria-label="장면 개체"></select>
<div class="row"><button id="clone">복제</button><button id="remove">삭제</button></div>
<select id="model" aria-label="선택 마네킹 교체"></select>
<div id="transform"></div>
<h3>포즈 편집</h3>
<div class="row"><button id="ik">전신 IK</button><button id="fk">FK 회전</button></div>
<select id="joint" aria-label="관절"></select>
<div id="angles"></div>
<div class="row"><button id="pin">위치 고정</button><button id="feet">양발 고정</button></div>
<button id="clear">고정 모두 해제</button>
<div class="row"><button id="neutral">관절 초기화</button><button id="rest">포즈 초기화</button></div>
<small id="hint"></small></div></aside></section>
<footer><span id="notice"></span>빈 곳 · 회전　Alt · 이동　휠 · 확대　우클릭 · 고정　Shift · 깊이</footer>`
