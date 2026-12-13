// File offsets are safe JS integers. Virtual addresses always use BigInt.
const Memory = (() => {
  const hex = (n, digits = 0) => "0x" + n.toString(16).toUpperCase().padStart(digits, "0");
  const end = r => r.base + BigInt(r.size);
  function locate(sorted, address) {
    let left = 0, right = sorted.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (sorted[mid].base <= address) left = mid + 1;
      else right = mid;
    }
    const r = sorted[left - 1];
    return r && address < end(r) ? r : null;
  }

  // Microsoft MINIDUMP_DIRECTORY, MemoryListStream and Memory64ListStream.
  async function dump(file) {
    const invalid = () => { throw Error("Повреждённый или неполный файл Minidump."); };
    function check(offset, size) {
      if (!Number.isSafeInteger(offset + size) || offset < 0 || size < 0 ||
          offset + size > file.size) invalid();
    }
    async function read(offset, size) {
      check(offset, size);
      return new DataView(await file.slice(offset, offset + size).arrayBuffer());
    }
    const head = await read(0, 32);
    if (head.getUint32(0, true) !== 0x504d444d) throw Error("Нужен файл Windows Minidump (MDMP).");
    const count = head.getUint32(8, true);
    if (count > 4096) invalid();
    const dir = await read(head.getUint32(12, true), count * 12);
    const streams = new Map();
    for (let i = 0; i < count * 12; i += 12)
      streams.set(dir.getUint32(i, true), {at: dir.getUint32(i+8,true), size: dir.getUint32(i+4,true)});
    let width = 8;
    if (streams.has(7)) {
      const arch = (await read(streams.get(7).at, 2)).getUint16(0, true);
      if ([0,5,10].includes(arch)) width = 4;
    }
    const full = streams.has(9);
    const stream = streams.get(full ? 9 : 5);
    if (!stream) throw Error("Снимок не содержит MemoryList или Memory64List.");
    const prefix = full ? 16 : 4;
    const header = await read(stream.at, prefix);
    const n = full ? Number(header.getBigUint64(0,true)) : header.getUint32(0,true);
    if (n > 200000) throw Error("В снимке больше 200 000 регионов.");
    if (stream.size < prefix + n * 16) invalid();
    let cursor = full ? Number(header.getBigUint64(8,true)) : 0;
    const descriptors = await read(stream.at + prefix, n * 16);
    const regions = [];
    for (let i = 0; i < n * 16; i += 16) {
      const base = descriptors.getBigUint64(i,true);
      const size = full ? Number(descriptors.getBigUint64(i+8,true)) : descriptors.getUint32(i+8,true);
      const offset = full ? cursor : descriptors.getUint32(i+12,true);
      check(offset, size);
      if (size && base + BigInt(size) > 1n << 64n) invalid();
      if (size) regions.push({base, allocation: base, size, offset, kind: "Memory", flags: "—", state: "Dump"});
      cursor += size;
    }
    if (!regions.length) throw Error("В снимке нет сохранённых байтов.");
    regions.sort((a,b) => a.base < b.base ? -1 : a.base > b.base ? 1 : 0);
    // Some producers repeat overlapping descriptors. Keep only uncovered tails.
    const unique = [];
    for (const r of regions) {
      const prev = unique.at(-1);
      if (prev && end(prev) > r.base) {
        if (end(prev) >= end(r)) continue;
        const skip = Number(end(prev) - r.base);
        r.base += BigInt(skip);
        r.offset += skip;
        r.size -= skip;
        r.allocation = r.base;
      }
      unique.push(r);
    }
    // MINIDUMP_MODULE is 108 bytes. Only display the filename, never a full path.
    const moduleStream = streams.get(4);
    if (moduleStream) {
      const count = (await read(moduleStream.at,4)).getUint32(0,true);
      if (count > 16384 || moduleStream.size < 4 + count*108) invalid();
      const entries = await read(moduleStream.at+4,count*108);
      const modules = [];
      for (let i=0; i<count*108; i+=108) {
        modules.push({base:entries.getBigUint64(i,true),size:entries.getUint32(i+8,true),
                      nameAt:entries.getUint32(i+20,true)});
      }
      modules.sort((a,b) => a.base<b.base ? -1 : a.base>b.base ? 1 : 0);
      for (const r of unique) {
        const m = locate(modules,r.base);
        if (!m || end(r)>end(m)) continue;
        if (!m.title) {
          const len = (await read(m.nameAt,4)).getUint32(0,true);
          if (len>65536 || len%2) invalid();
          const path = new TextDecoder("utf-16le").decode(await read(m.nameAt+4,len));
          m.title = path.split(/[\\/]/).pop() || "Module";
        }
        r.kind = "Image";
        r.title = m.title + " +" + hex(r.base-m.base);
      }
    }
    return {mode: "dump", name: file.name, regions: unique, file, width};
  }
  const widths = {Uint8:1,Int8:1,Uint16:2,Int16:2,Uint32:4,Int32:4,
    Uint64:8,Int64:8,Float32:4,Float64:8,Pointer:8,"UTF-8":32,"UTF-16LE":64};
  const maxHeader = 32*1024*1024;
  function parse(s) {
    const digits = s.trim().replace(/^0x/i,"");
    if (!/^[0-9a-f]{1,16}$/i.test(digits)) throw Error("Введите адрес в HEX, до 16 цифр.");
    return BigInt("0x"+digits);
  }
  function raw(file,base,width) {
    if (![4,8].includes(width) || !file.size || base<0n || base+BigInt(file.size)>1n<<64n)
      throw Error("Проверьте размер файла и базовый адрес.");
    return {file,name:file.name,width,regions:[{base,size:file.size,offset:0,kind:"Binary"}]};
  }
  function slice(model,r,at,length) {
    const begin = r.offset+Number(at-r.base);
    return model.file.slice(begin,Math.min(begin+length,r.offset+r.size));
  }
  async function bytes(model,at,length) {
    const r = model && locate(model.regions,at);
    if (!r) return new DataView(new ArrayBuffer(0));
    return new DataView(await slice(model,r,at,length).arrayBuffer());
  }
  function interpret(v,offset,type,width) {
    const available = v.byteLength-offset;
    if (available<=0) return "—";
    if (type.startsWith("UTF")) {
      const step = type==="UTF-8"?1:2;
      const max = Math.min(available,widths[type]);
      let n=0;
      while (n+step<=max && (step===1?v.getUint8(offset+n):v.getUint16(offset+n,true))) n+=step;
      return new TextDecoder(type).decode(new Uint8Array(v.buffer,v.byteOffset+offset,n))
        .replace(/[\x00-\x1f\x7f]/g,"·") || "—";
    }
    if (available<(type==="Pointer"?width:widths[type])) return "—";
    if (type==="Pointer") return hex(width===4?v.getUint32(offset,true):v.getBigUint64(offset,true),width*2);
    const method = type==="Uint64"||type==="Int64"?"getBig"+type:"get"+type;
    return String(v[method](offset,true));
  }
  // AOS1: magic, uint32 LE header length, JSON metadata, packed byte ranges.
  function snapshot(model,name,from=0n,to=1n<<64n) {
    const regions=[],parts=[];
    for (const r of model.regions) {
      const start=r.base>from?r.base:from;
      const finish=end(r)<to?end(r):to;
      if (finish<=start) continue;
      const size=Number(finish-start);
      regions.push({base:hex(start),size,kind:r.kind,title:r.title});
      parts.push(slice(model,r,start,size));
    }
    if (!parts.length) throw Error("В диапазоне нет данных.");
    const fields=(model.fields||[]).filter(f=>parse(f.at)>=from && parse(f.at)<to);
    const meta = new TextEncoder().encode(JSON.stringify({name,created:new Date().toISOString(),
      width:model.width,regions,fields}));
    if (meta.length>maxHeader) throw Error("Слишком много метаданных. Выберите меньший диапазон.");
    const head = new DataView(new ArrayBuffer(8));
    head.setUint32(0,0x414f5331);
    head.setUint32(4,meta.length,true);
    return new Blob([head,meta,...parts],{type:"application/octet-stream"});
  }
  async function reopen(file) {
    const fail=()=>{throw Error("Повреждённый снимок AOS1.");};
    if (file.size<8) fail();
    const head = new DataView(await file.slice(0,8).arrayBuffer());
    const n=head.getUint32(4,true);
    if (head.getUint32(0)!==0x414f5331 || n>maxHeader || n+8>file.size) fail();
    const m=JSON.parse(await file.slice(8,8+n).text());
    if (![4,8].includes(m.width) || typeof m.name!=="string" || typeof m.created!=="string" ||
        !Array.isArray(m.regions) || !m.regions.length || m.regions.length>200000 ||
        !Array.isArray(m.fields) || m.fields.length>500) fail();
    let offset=8+n, last=0n;
    const regions=m.regions.map(r=>{
      const base=parse(r.base);
      if (base<last || !Number.isSafeInteger(r.size) || r.size<=0 ||
          !["Binary","Memory","Image"].includes(r.kind) ||
          (r.title!==undefined && typeof r.title!=="string")) fail();
      const item={base,offset,size:r.size,kind:r.kind,title:r.title};
      offset+=r.size;
      last=end(item);
      if (offset>file.size || last>1n<<64n) fail();
      return item;
    });
    if (offset!==file.size) fail();
    for (const f of m.fields) {
      if (!locate(regions,parse(f.at)) || typeof f.name!=="string" || typeof f.type!=="string" ||
          !Object.hasOwn(widths,f.type)) fail();
    }
    return {name:m.name,created:m.created,width:m.width,fields:m.fields,regions,file};
  }
  async function pointers(model,at) {
    const v=await bytes(model,at,256), list=[];
    for (let i=0;i+model.width<=v.byteLength;i+=model.width) {
      const target=model.width===4?BigInt(v.getUint32(i,true)):v.getBigUint64(i,true);
      if (target && locate(model.regions,target)) list.push({delta:i,target});
    }
    return list;
  }

  // Sweep the union of sorted virtual ranges. Missing bytes are distinct from zero.
  async function compare(a,b,progress=()=>{},signal) {
    const out={changed:0,same:0,onlyA:0,onlyB:0,runs:[],count:0};
    let i=0,j=0,at=0n,previous,then=Date.now();
    function run(kind,base,length) {
      out[kind]+=length;
      if (previous && previous.kind===kind && end(previous)===base) previous.size+=length;
      else {
        previous={kind,base,size:length};
        if (out.runs.length<500) out.runs.push(previous);
        out.count++;
      }
    }
    const total=[...a.regions,...b.regions].reduce((n,r)=>n+r.size,0);
    while (i<a.regions.length || j<b.regions.length) {
      signal?.throwIfAborted();
      const x=a.regions[i],y=b.regions[j];
      const next=(!y || (x && x.base<y.base))?x.base:y.base;
      if (at<next) at=next;
      const hasA=x && x.base<=at,hasB=y && y.base<=at;
      let stop=hasA?end(x):end(y);
      if (x && !hasA && x.base<stop) stop=x.base;
      if (y && (hasB?end(y):y.base)<stop) stop=hasB?end(y):y.base;
      if (hasA && hasB) {
        const n=Math.min(1024*1024,Number(stop-at));
        const [u,v]=await Promise.all([slice(a,x,at,n).arrayBuffer(),slice(b,y,at,n).arrayBuffer()]);
        const p=new Uint8Array(u),q=new Uint8Array(v);
        let k=0;
        while (k<n) {
          if (p[k]===q[k]) { out.same++; k++; continue; }
          const start=k++;
          while (k<n && p[k]!==q[k]) k++;
          if (out.runs.length<500) run("changed",at+BigInt(start),k-start);
          else if (start===0) run("changed",at,k);
          else {out.changed+=k-start;out.count++;previous=null;}
        }
        at+=BigInt(n);
      } else {
        run(hasA?"onlyA":"onlyB",at,Number(stop-at));
        at=stop;
      }
      if (x && at>=end(x)) i++;
      if (y && at>=end(y)) j++;
      if (Date.now()-then>100) {
        progress((2*(out.same+out.changed)+out.onlyA+out.onlyB)/total);
        await new Promise(resolve=>setTimeout(resolve,0));
        then=Date.now();
      }
    }
    signal?.throwIfAborted();
    return out;
  }
  return {hex,end,locate,dump,raw,parse,bytes,widths,interpret,snapshot,reopen,pointers,compare};
})();
if (typeof module !== "undefined") module.exports = Memory;
