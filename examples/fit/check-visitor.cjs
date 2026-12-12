// No account, local files or model keys needed by the visitor.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge"});
  try{
    const p=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.setDefaultTimeout(15000);
    const el=id=>p.locator("#"+id);
    async function click(id,endpoint){
      const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/api/"+endpoint),{timeout:85000}),el(id).click()]);
      assert.ok(r.ok(),await r.text());
      return r.json();
    }
    async function capture(step){
      if(process.env.CAPTURE) await p.screenshot({path:process.env.CAPTURE+"/"+step+".png"});
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),step);
    }
    await p.goto(process.argv[2]||"http://127.0.0.1:8796/");
    await p.click('nav a[href="#desk"]');
    await el("mesh-check").locator(".mesh-size").waitFor();
    await capture("entry");
    const plan=await click("try-fit","plan");
    const a=plan.routes.find(r=>r.id===plan.recommended);
    assert.deepEqual(a.batches.map(b=>b.pieces),[1,5]);
    assert.equal(a.fit_comparison.held_back,5);
    assert.equal(plan.mesh.opening.min_mm,9);
    await el("trial-next").waitFor();
    await capture("sample");
    let model="manual";
    if(await el("brief-controls").isVisible()){
      const choice=await click("trial-next","agent");
      assert.equal(choice.tool,"revise_fit");
      model=choice.model;
    }else await el("trial-next").click();
    await el("try-new").click();
    await el("fit-preview").filter({hasText:"9 → 11 mm"}).waitFor();
    await capture("change");
    await el("revision-confirm").check();
    const revised=await click("revision-run","revision");
    const b=revised.routes.find(r=>r.id===revised.recommended);
    assert.equal(revised.input.progress.remaining,5);
    assert.equal(revised.input.progress.accepted,0);
    assert.equal(revised.input.progress.spent,4);
    assert.equal(revised.mesh.opening.min_mm,11);
    await el("result").getByText(/9 → 11 mm/).waitFor();
    await capture("replan");
    const [doc]=await Promise.all([p.waitForEvent("download"),el("handoff").click()]);
    assert.match(await fs.readFile(await doc.path(),"utf8"),/9 → 11 mm/);
    await el("quantity").fill("1");
    assert.equal(await el("milestone").isChecked(),false);
    assert.ok(await el("export").isDisabled());
    const single=await click("run","plan");
    assert.equal(single.input.quantity,1);
    await click("try-fit","plan");
    await el("trial-pass").click();
    await el("minutes").fill("280");
    await el("spent").fill("4");
    const pass=await click("run","plan");
    assert.equal(pass.input.progress.accepted,1);
    assert.equal(pass.input.progress.remaining,5);
    assert.equal(pass.input.fit_minutes,0);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({model,first:a.batches,compare:a.fit_comparison,planned:a.upper_minutes,
      second:b.batches,cost:b.cost,acceptedOnPass:pass.input.progress.accepted}));
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
