"use strict";
const {hex, end, locate} = Memory;
const $ = id => document.getElementById(id);
const pageSize = 256;
let source, region, address, historyList, position, groups, request = 0, paint = 0;
let expanded = new Set(), treePages = new Map();
const live = () => source.mode === "live";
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
  source = model;
  groups = new Map();
  for (const r of source.regions) {
    r.search = [r.title,hex(r.base),fmt(r.base),r.kind,r.flags,r.state].join(" ").toLowerCase();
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
  $("summary").textContent = source.name + (live() ? " · PID " + source.pid + " · " + source.time : "") +
    " · " + size(source.regions.reduce((s,r) => s+r.size,0)) + (live() ? " адресного пространства" : "");
  $("refresh").hidden = !live();
  $("pager").hidden = live();
  for (const id of ["demo","open","live"])
    $(id).classList.toggle("selected", source.mode === (id === "open" ? "dump" : id));
  $("note").textContent = live()
    ? "VirtualQueryEx показывает границы и атрибуты регионов. Содержимое памяти процесса не читается. Карта обновляется вручную."
    : source.mode === "demo" ? "Учебная модель с вымышленными адресами и полями. Выберите байт или перейдите по ссылке в таблице полей."
    : "Файл остаётся в браузере. Число, попавшее в диапазон снимка, не обязательно является указателем.";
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
    if (live()) {
      const commit = list.reduce((n,x) => n+(x.state==="Commit" ? x.size : 0),0);
      folder.append(el("small","Commit · " + size(commit),"aggregate"));
    }
    const start = treePages.get(key) || 0;
    function move(step) {
      treePages.set(key, start + step);
      tree();
      $("tree").scrollTop = 0;
    }
    if (start > 0) folder.append(btn("↑ Предыдущие", () => move(-limit)));
    let block, allocation;
    for (const r of list.slice(start,start+limit)) {
      if (live() && allocation !== r.allocation) {
        allocation = r.allocation;
        block = el("details",null,"allocation");
        block.open = allocation === region.allocation || !!filter;
        block.append(el("summary",fmt(allocation)));
        folder.append(block);
      }
      const row = btn(null, () => go(r.base), "row" + (r === region ? " selected" : ""));
      row.dataset.base = r.base;
      const label = el("span");
      label.append(el("b",nameOf(r)),el("small",r.title ? fmt(r.base) : r.state + "  " + r.flags));
      row.append(label,el("span", size(r.size),"size"));
      (block || folder).append(row);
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
    (live() ? "   ·   " + r.state + "   ·   " + r.flags : "   ·   +" + hex(address-r.base,2));
  const rev = ++paint;
  $("inspector").replaceChildren();
  $("links").replaceChildren();
  $("viewer").replaceChildren();
  if (live()) renderMap(r);
  else renderBytes(r,Number(address-r.base),rev).catch(e => {
    if (rev === paint) message("Не удалось прочитать файл. " + e.message);
  });
}
function pair(label,value) {
  const row = el("div",null,"pair");
  row.append(el("span",label),el("b",value));
  $("inspector").append(row);
}
function link(label,value,target,selected = false) {
  const row = btn(null, () => go(target), "line" + (selected ? " selected" : ""));
  row.append(el("span",label),el("em",value + " ↗"));
  $("links").append(row);
}
function renderMap(r) {
  $("heading").textContent = "Блок выделения";
  $("format").textContent = "Windows";
  $("related").textContent = "Регионы блока";
  const list = source.regions.filter(x => x.allocation === r.allocation);
  const total = list.reduce((n,x) => n+x.size,0);
  $("hint").textContent = list.length + " · " + size(total);
  const chart = el("div",null,"bar");
  for (const x of list) {
    const b = btn("", () => go(x.base), x === r ? "selected" : "");
    b.style.flexGrow = x.size / total * 100;
    b.title = fmt(x.base) + " · " + size(x.size);
    chart.append(b);
  }
  $("viewer").append(chart, el("p", "Доля выбранного региона в блоке · " + (100*r.size/total).toFixed(2) + " %"));
  const idx = list.indexOf(r);
  const start = Math.max(0,idx-24);
  if (start) link("Предыдущие", "↑",list[start-1].base);
  for (const x of list.slice(start,start+50))
    link(fmt(x.base), x.state+" · "+x.flags+" · "+size(x.size),x.base,x===r);
  if (list.length > start+50) link("Следующие", "↓", list[start+50].base);
  pair("Адрес",fmt(address));
  pair("База блока",fmt(r.allocation));
  pair("Смещение","+" + hex(address-r.base));
  pair("Байт",r.size.toLocaleString("ru"));
  pair("Тип",r.kind);
  pair("Состояние",r.state);
  pair("Права",r.flags);
  $("inspector").append(el("p","R — чтение, W — запись, X — исполнение, C — копирование при записи. Guard — охраняемая страница."));
}
function pointer(view, offset) {
  if (view.byteLength-offset < source.width) return null;
  return source.width === 8 ? view.getBigUint64(offset,true) : BigInt(view.getUint32(offset,true));
}
async function renderBytes(r, offset, rev) {
  const start = Math.floor(offset/pageSize)*pageSize;
  const length = Math.min(pageSize,r.size-start);
  const buffer = await source.file.slice(r.offset+start,r.offset+Math.min(start+length+32,r.size)).arrayBuffer();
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
  for (const [type,width] of [["Uint8",1],["Uint16",2],["Int32",4],["Uint32",4],["BigInt64",8],["Float32",4],["Float64",8]]) {
    const value = at+width<=v.byteLength ? v["get"+type](at,true) : null;
    pair(type.replace("Big","").replace("Uint","UInt"),value===null ? "—" :
      type.startsWith("Float") ? Number(value.toPrecision(8)).toString() : String(value));
  }
  const ptr = pointer(v,at);
  pair("Pointer",ptr==null ? "—" : fmt(ptr));
  const str = new TextDecoder().decode(bytes.slice(at,at+32)).split("\0")[0];
  pair("UTF-8",str.replace(/[\x00-\x1f\x7f]/g,"·") || "—");
  if (ptr && locate(source.regions,ptr))
    $("inspector").append(btn("Перейти по адресу →",() => go(ptr),"target"));
  $("related").textContent = r.labels ? "Поля структуры" : "Возможные ссылки";
  $("hint").textContent = r.labels ? "Смещение / поле" : "На текущей странице";
  if (r.labels) {
    for (const [pos,label] of r.labels) {
      const target = label.includes("→") ? pointer(v,pos) : r.base+BigInt(pos);
      link("+"+hex(pos,2),label,target,offset===pos);
    }
  } else {
    for (let j=Number((-page & BigInt(source.width-1)));j<length;j+=source.width) {
      const p = pointer(v,j);
      if (p && locate(source.regions,p)) link("+"+hex(j+start,2),fmt(p),p,j===at);
    }
    if (!$("links").childElementCount) $("links").append(el("p","На странице нет выровненных значений, совпадающих с адресами снимка."));
  }
}
async function load(fn) {
  const id = ++request;
  message();
  try {
    const model = await fn();
    if (request === id) install(model, live() && model.pid === source.pid ? address : null);
  } catch (e) {
    if (request === id) message(e.message + " Текущий источник не изменён.");
  }
}
$("demo").onclick = () => { ++request; install(Memory.demo()); };
$("live").onclick = $("refresh").onclick = () => load(async () => {
  if (location.protocol === "file:") throw Error("Для карты запустите run-devtree.ps1 и откройте сайт по HTTP.");
  const res = await fetch("/api/map");
  if (!res.headers.get("content-type")?.includes("application/json")) throw Error("Запустите server.py.");
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  for (const r of data.regions) {
    r.base = BigInt(r.base);
    r.allocation = BigInt(r.allocation);
  }
  return {...data, mode:"live", time:new Date().toLocaleTimeString("ru")};
});
$("open").onclick = () => $("file").click();
$("file").onchange = () => {
  const file = $("file").files[0];
  if (file) load(() => Memory.dump(file));
  $("file").value = "";
};
$("jump").onsubmit = e => {
  e.preventDefault();
  const s = $("address").value.trim().replace(/^0x/i,"");
  if (!/^[a-f0-9]{1,16}$/i.test(s)) return message("Введите HEX-адрес длиной до 16 цифр.");
  go(BigInt("0x"+s));
};
$("search").oninput = () => {treePages.clear(); tree();};
$("back").onclick = () => go(historyList[--position],false);
$("next").onclick = () => go(historyList[++position],false);
$("help").onclick = () => document.querySelector("dialog").showModal();
$("viewer").onkeydown = e => {
  if (live()) return;
  const cols = $("viewer").querySelector("tr")?.children.length-2;
  const delta = {ArrowLeft:-1,ArrowRight:1,ArrowUp:-cols,ArrowDown:cols}[e.key];
  if (!delta) return;
  e.preventDefault();
  const target = address + BigInt(delta);
  if (target>=region.base && target<end(region)) go(target);
};
install(Memory.demo());
