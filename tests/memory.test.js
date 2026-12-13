const test = require("node:test");
const assert = require("node:assert/strict");
const {demo, dump, locate} = require("../memory.js");

test("Demo: follow player and read health", async () => {
  const d = demo();
  const view = new DataView(await d.file.arrayBuffer());
  const player = locate(d.regions,view.getBigUint64(0,true));
  assert.equal(player.title,"Player");
  assert.equal(view.getUint32(player.offset+8,true),875);
  assert.equal(locate(d.regions,player.base+64n),null);
});

function fixture(full) {
  const b = Buffer.alloc(512);
  b.write("MDMP");
  b.writeUInt32LE(3,8);
  b.writeUInt32LE(32,12);
  function directory(at,kind,size,offset) {
    b.writeUInt32LE(kind,at);
    b.writeUInt32LE(size,at+4);
    b.writeUInt32LE(offset,at+8);
  }
  directory(32,full?9:5,full?32:20,80);
  directory(44,4,112,128);
  directory(56,7,56,352);
  b.writeUInt16LE(full?9:0,352);
  b.writeUInt32LE(1,80);
  if (full) b.writeBigUInt64LE(448n,88);
  const base = full?0xfffe123456789abcn:0x2000n;
  const at = full?96:84;
  b.writeBigUInt64LE(base,at);
  b.writeUInt32LE(64,at+8);
  if (!full) b.writeUInt32LE(448,at+12);
  b.writeUInt32LE(1,128);
  b.writeBigUInt64LE(base,132);
  b.writeUInt32LE(128,140);
  b.writeUInt32LE(256,152);
  const name = Buffer.from("C:\\test\\sample.dll","utf16le");
  b.writeUInt32LE(name.length,256);
  name.copy(b,260);
  return {b,base};
}
for (const full of [true,false]) {
  test("Module and region for stream " + (full?9:5),async () => {
    const {b,base} = fixture(full);
    const d = await dump(new Blob([b]));
    assert.equal(d.width,full?8:4);
    assert.equal(d.regions[0].base,base);
    assert.equal(d.regions[0].offset,448);
    assert.equal(d.regions[0].title,"sample.dll +0x0");
    assert.equal(locate(d.regions,base+63n),d.regions[0]);
    assert.equal(locate(d.regions,base+64n),null);
    await assert.rejects(dump(new Blob([b.subarray(0,511)])));
  });
}
test("Malformed header or directory",async () => {
  await assert.rejects(dump(new Blob([new Uint8Array(50)])));
  const {b} = fixture(false);
  b.writeUInt32LE(0xffffffff,12);
  await assert.rejects(dump(new Blob([b])));
});
