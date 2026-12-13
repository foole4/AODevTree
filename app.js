"use strict";
const {hex, end, locate} = Memory;
const $ = id => document.getElementById(id);
const pageSize = 256;
let source, region, address, historyList, position, groups, request = 0, paint = 0;
let expanded = new Set(), treePages = new Map();
let other, scan, pending;
const fmt = n => hex(n, 8);
const nameOf = r => r.title || fmt(r.base);
function size(n) {
  const units = ["Б","КиБ","МиБ","ГиБ","ТиБ"];
  let i = 0;
  while (n >= 1024 && i < 4) { n /= 1024; i++; }
  return +n.toFixed(2) + " " + units[i];
}
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function btn(text, fn, cls) {
  const b = el("button", text, cls);
  b.onclick = fn;
  return b;
}
function message(text = "") {
  $("message").textContent = text;
  $("message").hidden = !text;
}
function install(model, preferred) {
  if (!model.regions.length) throw Error("Нет доступных регионов.");
  cancelScan();
  source = model;
  source.fields ??= [];
  $("welcome").hidden=true;
  document.querySelector(".layout").hidden=false;
  $("second").disabled=$("save").disabled=false;
  $("swap").disabled=$("comparison").hidden=$("closeB").hidden=!other;
  $("compTitle").textContent=other?"A · "+source.name+"  →  B · "+other.name:"";
  $("stats").textContent="";
  $("changes").replaceChildren();
  groups = new Map();
  for (const r of source.regions) {
    r.search = [r.title,hex(r.base),fmt(r.base),r.kind].join(" ").toLowerCase();
    if (!groups.has(r.kind)) groups.set(r.kind, []);
    const list = groups.get(r.kind);
    r.index = list.length;
    list.push(r);
  }
  expanded = new Set(groups.keys());
  treePages.clear();
  historyList = [];
  position = -1;
  region = null;
  $("search").value = "";
  $("summary").textContent = source.name + " · " + size(source.regions.reduce((s,r) => s+r.size,0)) +
    (source.created?" · "+new Date(source.created).toLocaleString("ru"):"");
  $("note").textContent = other ? "Сравнение по адресам. Оранжевый — изменено, синий — только в A. Значения указаны в порядке A → B."
    : "Файл остаётся в браузере. Совпадение с адресом не гарантирует, что значение является указателем.";
  go(preferred != null && locate(source.regions,preferred) ? preferred : source.regions[0].base);
}
function tree() {
  const filter = $("search").value.trim().toLowerCase();
  $("tree").replaceChildren();
  let count = 0;
  for (const [key, all] of groups) {
    const list = filter ? all.filter(r => r.search.includes(filter)) : all;
    if (!list.length) continue;
    count += list.length;
    const folder = el("details");
    folder.open = !!filter || expanded.has(key);
    folder.ontoggle = () => {
      if (!folder.isConnected || filter) return;
      if (folder.open) expanded.add(key);
      else expanded.delete(key);
    };
    folder.append(el("summary", key + "  ·  " + list.length));
    const limit = 60;
    const start = treePages.get(key) || 0;
    function move(step) {
      treePages.set(key, start + step);
      tree();
      $("tree").scrollTop = 0;
    }
    if (start > 0) folder.append(btn("↑ Предыдущие", () => move(-limit)));
    for (const r of list.slice(start,start+limit)) {
      const row = btn(null, () => go(r.base), "row" + (r === region ? " selected" : ""));
      row.dataset.base = r.base;
      const label = el("span");
      label.append(el("b",nameOf(r)),el("small",r.title ? fmt(r.base) : r.kind));
      row.append(label,el("span", size(r.size),"size"));
      folder.append(row);
    }
    if (start+limit < list.length) folder.append(btn("↓ Следующие", () => move(limit)));
    $("tree").append(folder);
  }
  $("count").textContent = count;
  if (!count) $("tree").append(el("p","Совпадений нет"));
}
function go(target, remember = true) {
  const r = locate(source.regions,target);
  if (!r) return message("Адрес не входит в доступные регионы.");
  message();
  if (remember && historyList[position] !== target) {
    historyList.splice(position+1);
    historyList.push(target);
    if (historyList.length > 300) historyList.shift();
    position = historyList.length-1;
  }
  $("back").disabled = position < 1;
  $("next").disabled = position >= historyList.length-1;
  const changed = r !== region;
  region = r;
  address = target;
  if (changed || !$("tree").querySelector(".selected")) {
    const matching = $("search").value.trim().toLowerCase();
    if (!r.search.includes(matching)) {
      $("search").value = "";
      treePages.clear();
    }
    const group = groups.get(r.kind);
    const index = $("search").value ? group.filter(x => x.search.includes(matching)).indexOf(r) : r.index;
    treePages.set(r.kind, Math.floor(index/60)*60);
    expanded.add(r.kind);
    const item = $("tree").querySelector('[data-base="' + r.base + '"]');
    if (item && !matching && item.closest("details").open && item.offsetHeight) {
      $("tree").querySelector(".selected")?.classList.remove("selected");
      item.classList.add("selected");
    } else tree();
    const row = $("tree").querySelector(".selected");
    if (row) $("tree").scrollTop += row.getBoundingClientRect().top - $("tree").getBoundingClientRect().top - 80;
  }
  $("address").value = fmt(address);
  $("path").textContent = source.name + "   /   " + r.kind;
  $("title").textContent = nameOf(r);
  $("details").textContent = fmt(r.base) + " — " + fmt(end(r)-1n) + "   ·   " + size(r.size) +
    ("   ·   +" + hex(address-r.base,2));
  const rev = ++paint;
  $("inspector").replaceChildren();
  $("links").replaceChildren();
  $("viewer").replaceChildren();
  $("fields").replaceChildren();
  renderBytes(r,Number(address-r.base),rev).catch(e => {
    if (rev === paint) message("Не удалось прочитать файл. " + e.message);
  });
}
function pair(label,value) {
  const row = el("div",null,"pair");
  row.append(el("span",label),el("b",value));
  $("inspector").append(row);
}
async function pageB(start,n) {
  const out=new Int16Array(n).fill(-1);
  if (!other) return out;
  const stop=start+BigInt(n);
  const model=other;
  for (const r of model.regions) {
    if (r.base>=stop) break;
    if (end(r)<=start) continue;
    const at=r.base<start?start:r.base;
    const offset=Number(at-start);
    const v=await Memory.bytes(model,at,n-offset);
    out.set(new Uint8Array(v.buffer),offset);
  }
  return out;
}
async function renderBytes(r, offset, rev) {
  const start = Math.floor(offset/pageSize)*pageSize;
  const length = Math.min(pageSize,r.size-start);
  const [buffer,reference,bView] = await Promise.all([
    source.file.slice(r.offset+start,r.offset+Math.min(start+length+64,r.size)).arrayBuffer(),
    pageB(r.base+BigInt(start),length),Memory.bytes(other,address,64)]);
  if (rev !== paint) return;
  const bytes = new Uint8Array(buffer), v = new DataView(buffer);
  const at = offset-start;
  const page = r.base + BigInt(start);
  $("heading").textContent = "Байты · HEX";
  $("page").textContent = 1+start/pageSize + " / " + Math.ceil(r.size/pageSize);
  $("prevPage").disabled = !start;
  $("nextPage").disabled = start+length >= r.size;
  $("prevPage").onclick = () => go(page-256n);
  $("nextPage").onclick = () => go(page+256n);
  const table = el("table");
  const cols = $("viewer").clientWidth < 665 ? 8 : 16;
  const head = el("tr");
  head.append(el("th","+HEX"));
  for (let j=0;j<cols;j++) head.append(el("th",hex(j,2).slice(2)));
  head.append(el("th","ASCII"));
  table.append(head);
  const ascii = b => b>=32 && b<=126 ? String.fromCharCode(b) : "·";
  for (let i=0;i<length;i+=cols) {
    const tr = el("tr");
    tr.append(el("td",hex(start+i,4).slice(2)));
    for (let j=i;j<i+cols;j++) {
      const td = el("td");
      if (j<length) {
        const b = btn(hex(bytes[j],2).slice(2), () => {
          $("viewer").focus({preventScroll:true});
          go(page+BigInt(j));
        },j===at ? "chosen" : j>at && j<at+source.width ? "inrange" : !bytes[j] ? "zero" : "");
        b.title = fmt(page+BigInt(j));
        if (other) {
          if (reference[j]!==bytes[j]) b.classList.add(reference[j]<0?"missing":"diff");
          b.title+=" · B "+(reference[j]<0?"—":hex(reference[j],2));
        }
        b.tabIndex = -1;
        td.append(b);
      }
      tr.append(td);
    }
    tr.append(el("td",Array.from(bytes.slice(i,Math.min(i+cols,length)),ascii).join("")));
    table.append(tr);
  }
  $("viewer").append(table);
  $("format").textContent = "LE · " + source.width*8 + " бит";
  pair("Адрес",fmt(address));
  pair("Смещение","+"+hex(offset,2));
  if (other) pair("HEX · A → B",hex(bytes[at],2)+" → "+(reference[at]<0?"—":hex(reference[at],2)));
  for (const type of Object.keys(Memory.widths)) {
    const a=Memory.interpret(v,at,type,source.width);
    const b=other && Memory.interpret(bView,0,type,other.width);
    pair(type,other && b!==a ? a+" → "+b:a);
  }
  const ptr=Memory.interpret(v,at,"Pointer",source.width);
  if (ptr!=="—" && BigInt(ptr) && locate(source.regions,BigInt(ptr)))
    $("inspector").append(btn("Перейти по адресу →",() => go(BigInt(ptr)),"target"));
  $("hint").textContent=fmt(address)+" · до 256 Б";
  await Promise.all([branches($("links"),address,[],rev),showFields(rev)]);
}
$("jump").onsubmit = e => {
  e.preventDefault();
  const s = $("address").value.trim().replace(/^0x/i,"");
  if (!/^[a-f0-9]{1,16}$/i.test(s)) return message("Введите HEX-адрес длиной до 16 цифр.");
  go(BigInt("0x"+s));
};
$("search").oninput = () => {treePages.clear(); tree();};
$("back").onclick = () => go(historyList[--position],false);
$("next").onclick = () => go(historyList[++position],false);
$("help").onclick=()=>$("guide").showModal();
$("viewer").onkeydown=e=>{
  const cols=$("viewer").querySelector("tr")?.children.length-2;
  const d={ArrowLeft:-1,ArrowRight:1,ArrowUp:-cols,ArrowDown:cols}[e.key];
  if (!d) return;
  e.preventDefault();
  const next=address+BigInt(d);
  if (next>=region.base && next<end(region)) go(next);
};

async function branches(container,base,parents,rev) {
  const links=await Memory.pointers(source,base);
  if (rev!==paint) return;
  if (!links.length) container.append(el("p","Нет совпадений с адресами снимка."));
  const chain=[...parents,base];
  for (const {delta,target} of links) {
    const loop=chain.includes(target);
    const title="+"+hex(delta,2)+" → "+fmt(target)+(loop?" · цикл":"");
    const box=el("details"), summary=el("summary",title);
    const jump=btn("Открыть",e=>{e.preventDefault();go(target);});
    summary.append(jump);
    box.append(summary);
    if (loop || chain.length>=24) {
      container.append(btn(title+" ↗",()=>go(target)),el("br"));
      continue;
    }
    box.ontoggle=()=>{
      if (!box.open || box.dataset.loaded) return;
      box.dataset.loaded="1";
      branches(box,target,chain,rev).catch(e=>message(e.message));
    };
    container.append(box);
  }
}
for (const type of Object.keys(Memory.widths)) $("type").append(el("option",type));
$("type").value="Uint32";
$("addField").onsubmit=e=>{
  e.preventDefault();
  const name=$("label").value.trim();
  if (!name) return;
  const at=hex(address),type=$("type").value;
  const existing=source.fields.find(f=>f.at===at && f.type===type);
  if (existing) existing.name=name;
  else {
    if (source.fields.length>=500) return message("Достигнут предел в 500 подписей.");
    source.fields.push({at,name,type});
  }
  source.dirty=true;
  $("label").value="";
  go(address,false);
};
async function showFields(rev) {
  const model=source, ref=other, current=region;
  $("fieldHint").textContent="От "+fmt(region.base);
  const list=model.fields.filter(f=>locate(model.regions,BigInt(f.at))===current)
    .sort((x,y)=>Number(BigInt(x.at)-BigInt(y.at)));
  if (!list.length) $("fields").append(el("p","Выберите первый байт поля и задайте его имя и тип."));
  const rows=await Promise.all(list.map(async f=>{
    const at=BigInt(f.at);
    const [va,vb]=await Promise.all([Memory.bytes(model,at,64),Memory.bytes(ref,at,64)]);
    const a=Memory.interpret(va,0,f.type,model.width);
    const b=ref && Memory.interpret(vb,0,f.type,ref.width);
    const row=el("div",null,"field");
    const jump=btn(null,()=>go(at),"line"+(at===address?" selected":""));
    jump.append(el("span","+"+hex(at-current.base,2)+" · "+f.name+" · "+f.type),
      el("em",ref && a!==b?a+" → "+b:a));
    const remove=btn("×",()=>{
      model.fields=model.fields.filter(x=>x!==f);
      model.dirty=true;
      go(address,false);
    });
    remove.title="Убрать подпись";
    row.append(jump,remove);
    return row;
  }));
  if (rev===paint) $("fields").append(...rows);
}

function accept(model,slot) {
  const old=slot==="B"?other:source;
  if (old?.dirty && !confirm("В снимке есть несохранённые подписи. Закрыть его?")) return;
  model.fields??=[];
  if (slot==="B") {
    other=model;
    install(source,address);
  } else install(model);
}
function pick(slot) {
  $("file").dataset.slot=slot;
  $("file").click();
}
$("open").onclick=$("start").onclick=()=>pick("A");
$("second").onclick=()=>pick("B");
$("file").onchange=async()=>{
  const file=$("file").files[0],slot=$("file").dataset.slot;
  $("file").value="";
  if (!file) return;
  const id=++request;
  try {
    const magic=await file.slice(0,4).text();
    if (id!==request) return;
    if (magic==="MDMP" || magic==="AOS1") {
      const model=await (magic==="MDMP"?Memory.dump(file):Memory.reopen(file));
      if (id===request) accept(model,slot);
    } else if (/\.(dmp|mdmp|aosnap)$/i.test(file.name)) {
      throw Error("Неизвестный формат снимка. Ожидается Windows Minidump или AOS1.");
    } else {
      pending={file,slot};
      $("rawName").textContent=file.name+" · "+size(file.size);
      $("base").value=slot==="B"?fmt(source.regions[0].base):"0x0";
      $("width").value=String(slot==="B"?source.width:8);
      $("raw").showModal();
    }
  } catch(e) {message(e.message);}
};
$("raw").onclose=()=>{ pending=null; };
$("cancelRaw").onclick=()=>$("raw").close();
$("importRaw").onsubmit=e=>{
  e.preventDefault();
  try {
    const {file,slot}=pending;
    const model=Memory.raw(file,Memory.parse($("base").value),Number($("width").value));
    $("raw").close();
    accept(model,slot);
  } catch(err) { $("rawName").textContent=err.message; }
};
function swap(at) {
  const next=other;
  other=source;
  install(next,at);
}
$("swap").onclick=()=>swap(address);
$("closeB").onclick=()=>{
  if (other.dirty && !confirm("Закрыть B без сохранения подписей?")) return;
  other=null;
  install(source,address);
};

$("save").onclick=()=>{
  $("filename").value=source.name.slice(0,120);
  $("scope").value="all";
  $("bounds").hidden=true;
  $("from").value=fmt(address);
  $("to").value=fmt(end(region)-1n);
  $("export").showModal();
};
$("cancelSave").onclick=()=>$("export").close();
$("scope").onchange=()=>{$("bounds").hidden=$("scope").value!=="range";};
$("write").onsubmit=e=>{
  e.preventDefault();
  try {
    const name=$("filename").value.trim()||"snapshot";
    let from,to;
    if ($("scope").value==="region") {from=region.base;to=end(region);}
    if ($("scope").value==="range") {
      from=Memory.parse($("from").value);
      to=Memory.parse($("to").value)+1n;
    }
    const file=Memory.snapshot(source,name,from,to);
    const a=el("a");
    a.download=name.replace(/[^а-яёa-z0-9._ -]/gi,"_")+".aosnap";
    a.href=URL.createObjectURL(file);
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
    if ($("scope").value==="all") source.dirty=false;
    $("export").close();
    message();
  } catch(err) {alert(err.message);}
};

function cancelScan() {
  scan?.abort();
  scan=null;
  $("compare").textContent="Сравнить целиком";
}
$("compare").onclick=async()=>{
  if (scan) {
    cancelScan();
    $("stats").textContent="Сравнение остановлено.";
    return;
  }
  scan=new AbortController();
  const op=scan;
  $("compare").textContent="Остановить";
  $("changes").replaceChildren();
  $("stats").textContent="Сравниваю…";
  try {
    const result=await Memory.compare(source,other,n=>{
      if (scan===op) $("stats").textContent="Сравниваю… "+Math.floor(n*100)+" %";
    },op.signal);
    if (scan!==op) return;
    const labels={changed:"Изменено",onlyA:"Только A",onlyB:"Только B",same:"Совпадает"};
    $("stats").textContent=Object.entries(labels).map(([k,v])=>v+" · "+result[k].toLocaleString("ru")+" Б").join("   /   ")+
      (result.count>500?" · Показаны первые 500 диапазонов.":"")+
      (result.changed+result.same===0?" · Нет общих адресов.":"");
    for (const r of result.runs) {
      const row=btn(null,()=>r.kind==="onlyB"?swap(r.base):go(r.base),"line");
      row.append(el("span",fmt(r.base)+" · "+size(r.size)),el("em",labels[r.kind]+(r.kind==="onlyB"?" · открыть в A":"")+" ↗"));
      $("changes").append(row);
    }
  } catch(err) {
    if (scan===op) $("stats").textContent=err.message;
  } finally { if (scan===op) cancelScan(); }
};
