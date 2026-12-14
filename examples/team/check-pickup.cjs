const {chromium}=require("playwright"),assert=require("node:assert/strict"),fs=require("node:fs");
(async()=>{
 const b=await chromium.launch({channel:"msedge"});
 try{
  const p=await b.newPage({viewport:{width:1366,height:820}});
  const errors=[];p.on("pageerror",e=>{errors.push(e.message);console.log(e.message)});
  p.setDefaultTimeout(22000);
  await p.goto(process.argv[2]);await p.click("#team-demo");
  const ready=()=>p.waitForFunction(()=>teamPlan&&!working&&!syncingSchool&&schoolPlan);
  await ready();
  const send=async(text,flag)=>{
   await p.fill("#team-text",text);
   const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/api/team-draft")),p.click("#team-ask")]);
   const data=await r.json();console.log(text,data.model,data.changes);assert.equal(data.changes.one_trip,flag);
   await p.waitForFunction(()=>!working);
  };
  await send("不可分批取件",true);
  await p.waitForSelector("#team-apply");
  assert.equal(await p.evaluate(()=>pending.plan.best.finish),277);
  await p.click("#team-apply");await ready();assert.ok(await p.isChecked("#team-one_trip"));
  await p.click("#walk-tabs button:last-child");
  const [note]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/api/order-note")),p.click("#walk-go")]);
  const d=await note.json();console.log(d);assert.match(d.note,/一次取齐/);await p.keyboard.press("Escape");
  await send("可以分批取件",false);
  assert.equal(await p.evaluate(()=>pending.plan.best.finish),217);
  await send("不可以分批取件",true);
  assert.equal(await p.evaluate(()=>pending),null);
  const get=async()=>{
   const [dl]=await Promise.all([p.waitForEvent("download"),p.click("#team-log-save")]);
   return fs.readFileSync(await dl.path(),"utf8");
  };
  const text=await get();for(const key of ["不可分批取件","不可以分批取件","一次取齐","277","217","申请草稿","deepseek"])assert.ok(text.includes(key),key);
  if(process.env.REPORT)fs.writeFileSync(process.env.REPORT,text);
  await p.click("#team-clear");assert.ok(!(await get()).includes("不可分批取件"));
  assert.deepEqual(errors,[]);console.log("pass",text.length);
 }finally{await b.close()}
})();