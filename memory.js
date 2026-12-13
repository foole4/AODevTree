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

  function demo() {
    const data = new Uint8Array(1024);
    const view = new DataView(data.buffer);
    const regions = [];
    function add(title, base, kind, fields) {
      const offset = regions.length * 256;
      const labels = new Map();
      for (const [at, name, type, value] of fields) {
        labels.set(at, name);
        if (type === "text") data.set(new TextEncoder().encode(value), offset + at);
        else if (type === "ptr") view.setBigUint64(offset + at, BigInt(value), true);
        else if (type === "f32") view.setFloat32(offset + at, value, true);
        else view.setUint32(offset + at, value, true);
      }
      regions.push({title, base: BigInt(base), allocation: BigInt(base), kind,
                    offset, size: 64, labels, flags: "RW-", state: "Demo"});
    }
    add("World", 0x100000, "Scene", [
      [0, "player → Player", "ptr", 0x200000], [8, "zone → Zone", "ptr", 0x300000],
      [16, "tick · uint32", "u32", 128], [24, "name · UTF-8", "text", "Sandbox"]
    ]);
    add("Player", 0x200000, "Scene", [
      [0, "name · UTF-8", "text", "Ada"], [8, "health · uint32", "u32", 875],
      [12, "maxHealth · uint32", "u32", 1000], [16, "x · float32", "f32", 12.5],
      [20, "y · float32", "f32", -3.75], [24, "bag → Bag", "ptr", 0x400000],
      [32, "world → World", "ptr", 0x100000]
    ]);
    add("Zone", 0x300000, "Data", [
      [0, "name · UTF-8", "text", "Meadow"], [8, "level · uint32", "u32", 4],
      [16, "world → World", "ptr", 0x100000]
    ]);
    add("Bag", 0x400000, "Data", [
      [0, "count · uint32", "u32", 2], [8, "item[0] · UTF-8", "text", "Wood"],
      [16, "amount[0] · uint32", "u32", 32], [24, "item[1] · UTF-8", "text", "Stone"],
      [32, "amount[1] · uint32", "u32", 8]
    ]);
    return {mode: "demo", name: "Sandbox", regions, file: new Blob([data]), width: 8};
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
  return {hex, end, locate, demo, dump};
})();
if (typeof module !== "undefined") module.exports = Memory;
