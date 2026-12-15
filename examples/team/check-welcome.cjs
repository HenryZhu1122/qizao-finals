// Usage: node examples/team/check-welcome.cjs URL [screenshot-prefix]
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
(async()=>{
 const b=await chromium.launch({channel:"msedge"});
 try{
  const p=await b.newPage({viewport:{width:1440,height:940}}),errors=[];
  p.on("pageerror",e=>errors.push(e.message));
  p.setDefaultTimeout(20000);
  const view=async(w,h)=>{await p.setViewportSize({width:w,height:h});await p.waitForTimeout(220)};
  const shot=async name=>{
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name);
    if(process.argv[3])await p.screenshot({path:process.argv[3]+name+".png"});
  };
  const waitFor=async n=>p.waitForFunction(t=>document.querySelector("#glance .quick-row:last-child b")?.textContent===t+" 分",n);
  const back=async()=>{await p.click(".wordmark");await p.waitForSelector(".mini-times")};
  await p.goto(process.argv[2]||"http://127.0.0.1:18789/");
  await waitFor(217);await shot("start");
  const bitmap=()=>p.evaluate(()=>$("blueprint").toDataURL());
  await p.click("#view-parts");await p.waitForSelector("#parts-view[open]");
  const original=await bitmap();
  await p.click(".part-key button:nth-child(2)");await p.waitForTimeout(120);
  assert.ok(original!==await bitmap());await p.click("#reset-model");await p.waitForTimeout(120);assert.ok(original===await bitmap());
  await p.keyboard.press("Escape");
  await p.click("#only-once");await waitFor(277);
  await p.click("#only-once");await waitFor(217);
  await p.click("#two-case");await waitFor(152);
  await p.click("#rush-case");await waitFor(238);
  await p.evaluate(()=>{for(const id of ["two-case","one-case","rush-case"])$(id).click()});
  await waitFor(238);
  for(const w of [1150,1024,981,800,761,640,430,375,320]){
    await view(w,840);await shot("home-"+w);
    assert.ok(await p.evaluate(()=>{
      const r=$("view-parts").getBoundingClientRect();
      return r.bottom<=$("now").getBoundingClientRect().top+1&&document.elementFromPoint(r.x+10,r.y+10)?.closest("#view-parts")!==null;
    }),"Viewer button should stay on top of illustration");
  }
  await view(1366,880);
  await p.click("#inspect-demo");
  await p.waitForFunction(()=>teamPlan?.best.finish===238&&schoolPlan&&!syncingSchool&&!working);
  assert.equal(await p.locator("#team-sites .handoff-time b").count(),3);
  assert.equal(await p.locator(".replay input").inputValue(),"178");
  await p.locator(".pins button").filter({hasText:"取齐"}).first().click();
  assert.equal(await p.locator(".replay input").inputValue(),"236");
  assert.match(await p.innerText(".paired"),/零件已齐/);
  await p.waitForTimeout(410);await shot("plan");
  await back();await p.click("#one-case");await waitFor(217);await view(375,812);
  for(const [i,sel] of ["#finish-chart","#team-text","#team-replacement","#school-order[open] select","#recovery-box[open]"].entries()){
   await p.click(".tour-card:nth-child("+(i+1)+")");
   await p.waitForFunction(()=>teamPlan?.best.finish===217&&!working);
   await p.waitForSelector(sel);await p.waitForTimeout(480);
   if(i===0){
     assert.equal(await p.locator(".replay input").inputValue(),"93");
     assert.match(await p.innerText(".paired"),/还不能开工/);
     assert.match(await p.innerText(".paired"),/正在装配，已取定位框、垫块/);
     await p.locator(".replay input").press("End");
     assert.equal(await p.locator(".paired span").allTextContents().then(a=>a.filter(x=>x==="已完工").length),2);
   }
   if(i===1)assert.match(await p.inputValue(sel),/一趟/);
   if(i===3)assert.match(await p.inputValue("#school-order textarea"),/白色/);
   if(i===4){
    assert.equal(await p.inputValue("#state-a"),"off");
    assert.equal(await p.inputValue("#received-2"),"2");
    assert.equal(await p.isChecked("#event-confirm"),false);
   }
   await shot("entry-"+i);
   if(i>=3)await p.keyboard.press("Escape");
   await back();
  }
  assert.deepEqual(errors,[]);
  console.log("Live preview, 9 widths, chart, model isolation, all 5 routes and mobile forms passed");
 }finally{await b.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
