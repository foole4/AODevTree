const test = require("node:test");
const assert = require("node:assert/strict");
const M = require("../memory.js");
const {dump, locate} = M;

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

test("AOS1 range preserves high addresses, labels, pointer size, data",async()=>{
  const base=0xfffedcba98761234n;
  const input=M.raw(new Blob([Buffer.from([3,4,5,6])]),base,4);
  input.fields=[{at:M.hex(base+1n),name:"поле",type:"Uint16"},
    {at:M.hex(base+3n),name:"за границей",type:"Uint8"}];
  const blob=M.snapshot(input,"часть",base+1n,base+3n);
  const output=await M.reopen(blob);
  assert.equal(output.width,4);
  assert.equal(output.name,"часть");
  assert.deepEqual(output.fields,[input.fields[0]]);
  assert.equal(output.regions[0].base,base+1n);
  const v=await M.bytes(output,base+1n,16);
  assert.equal(v.byteLength,2);
  assert.equal(M.interpret(v,0,"Uint16",4),"1284");
  assert.equal(M.interpret(v,0,"Pointer",4),"—");
  await assert.rejects(M.reopen(blob.slice(0,-1)));
  assert.throws(()=>M.snapshot(input,"empty",0n,100n));
});

test("Known links include cycles and exclude null and out-of-range values",async()=>{
  const buf=Buffer.alloc(16);
  buf.writeUInt32LE(0x1008);
  buf.writeUInt32LE(0x1010,4);
  buf.writeUInt32LE(0x1000,8);
  const m=M.raw(new Blob([buf]),4096n,4);
  assert.deepEqual(await M.pointers(m,4096n),[{delta:0,target:4104n},{delta:8,target:4096n}]);
  assert.equal(M.interpret(new DataView(buf.buffer,buf.byteOffset,16),0,"Pointer",4),"0x00001008");
});

function ranges(items) {
  const data=[],regions=[];
  for (const [at,values] of items) {
    regions.push({base:BigInt(at),size:values.length,offset:data.length,kind:"Memory"});
    data.push(...values);
  }
  return {width:8,file:new Blob([Uint8Array.from(data)]),regions};
}

test("Diff across gaps, overlaps and different region boundaries",async()=>{
  const a=ranges([[1,[0,1,2]],[4,[5,7]],[10,[9,8]]]);
  const b=ranges([[2,[1,8,9]],[6,[2]],[9,[5,9,8,7]]]);
  const result=await M.compare(await M.reopen(M.snapshot(a,"a")),b);
  assert.deepEqual([result.same,result.changed,result.onlyA,result.onlyB],[3,2,2,3]);
  assert.deepEqual(result.runs.map(r=>[r.base,r.size]),[[1n,1],[3n,2],[5n,1],[6n,1],[9n,1],[12n,1]]);
});

test("Diff across chunks, cancellation and bounded result list",async()=>{
  const base=0x800000n;
  const data=new Uint8Array(1024*1024+4);
  const a=M.raw(new Blob([data]),base,8);
  data.fill(1,data.length-8);
  const b=M.raw(new Blob([data]),base,8);
  const c=await M.compare(a,b);
  assert.equal(c.runs.length,1);
  assert.equal(c.changed,8);
  const op=new AbortController();
  op.abort();
  await assert.rejects(M.compare(a,b,undefined,op.signal));
  for (let i=0;i<2000;i+=2) data[i]=1;
  const d=await M.compare(a,M.raw(new Blob([data]),base,8));
  assert.equal(d.runs.length,500);
  assert.equal(d.changed,1008);
});

test("Unsigned 64-bit and text decoding",()=>{
  const buf=Buffer.alloc(16);
  buf.writeBigUInt64LE(0xffffffffffffffffn);
  buf.write("тест",8,"utf16le");
  const v=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  assert.equal(M.interpret(v,0,"Uint64",8),"18446744073709551615");
  assert.equal(M.interpret(v,8,"UTF-16LE",8),"тест");
});
