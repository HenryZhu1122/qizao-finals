// Run against a local instance or an authorized deployment, using only test files.
const {chromium}=require("playwright");
const assert=require("node:assert/strict");
const path=require("node:path");
const fs=require("node:fs");
(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge"});
  try{
    const p=await browser.newPage({viewport:{width:1280,height:880}});
    const errors=[],runs={};
    p.on("pageerror",e=>errors.push(e.message));
    const el=id=>p.locator("#team-"+id);
    p.setDefaultTimeout(20000);
    const capture=async name=>{
      if(process.env.CAPTURE)await p.screenshot({path:path.join(process.env.CAPTURE,"team-"+name+".png")});
      assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth+1));
    };
    async function act(id,endpoint="team"){
      const [response]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/api/"+endpoint),{timeout:85000}),el(id).click()]);
      const result=await response.json();
      assert.ok(response.ok(),result.error);
      if(endpoint==="team"){
        await el("result").waitFor();
        const r=result.best;
        assert.equal(r.finish,Math.max(r.full,r.kit+result.work));
        assert.equal(Math.round(r.cost*100),r.batches.reduce((n,b)=>n+Math.round(b.cost*100),0));
      }
      return result;
    }
    await p.goto(process.argv[2]||"http://127.0.0.1:8796/");
    await el("demo").waitFor();
    await p.waitForFunction(()=>!document.querySelector("#team-demo").disabled);
    await capture("entry");
    const single=runs.single=await act("demo");
    assert.equal(single.checked,6);
    assert.ok(single.baseline.kit>single.best.kit);
    assert.equal(single.baseline.finish-single.best.finish,60);
    assert.equal(single.baseline.cost,single.best.cost);
    await el("sites").filter({hasText:/排队|无法核对/}).waitFor();
    console.log(await el("sites").innerText());
    await capture("single");
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await el("off_b").uncheck();
    const both=runs.both=await act("run");
    assert.equal(both.checked,24);
    assert.ok(both.best.finish<=single.best.finish);
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await el("wait_b").fill("120");
    const slow=runs.slow=await act("run");
    assert.ok(slow.best.finish<slow.fastest.finish);
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await el("goal").selectOption("kit");
    await el("wait_b").fill("");
    const early=runs.early=await act("run");
    assert.ok(early.best.kit<=both.best.kit);
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await el("minutes").fill("120");
    assert.equal((runs.urgent=await act("run")).best.on_time,false);
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await el("budget").fill("10");
    assert.equal((runs.short=await act("run")).best.affordable,false);
    await p.click(".wordmark");
        await act("demo");
    if(await el("ask").isEnabled()){
      await el("text").fill("2号定位框已经全部拿到了。B 恢复接单，预计再等 20 分钟，离验车还有 180 分钟，优先尽早完成联调。");
      const data=runs.agent=await act("ask","team-draft");
      console.log(JSON.stringify(data));
      assert.deepEqual(data.changes.done,[2]);
      assert.equal(data.changes.off_b,false);
      assert.equal(data.changes.wait_b,20);
      assert.equal(data.changes.minutes,180);
      assert.equal(await el("done-2").isChecked(),false);
      await capture("draft");
      const updated=runs.updated=await act("apply");
      assert.ok(!updated.best.batches.some(b=>b.part===2));
      assert.equal(updated.waits.large[0],20);
    }
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await el("done-1").check();await el("done-2").check();await el("done-3").check();
    const done=await act("run");
    assert.equal(done.best.cost,0);assert.equal(done.best.kit,0);
    await p.setViewportSize({width:390,height:844});
    const files=["frame-opening-11mm.stl","spacer.stl","frame-opening-9mm.stl"].map(f=>path.resolve(__dirname,"../../qizao/web",f));
    await p.click(".wordmark");
    const [chooser]=await Promise.all([p.waitForEvent("filechooser"),p.click("#upload-all")]);
    await chooser.setFiles(files);
    await el("qty-2").fill("3");
    await el("needed-3").check();
    await capture("upload");
    const own=runs.upload=await act("run");
    assert.equal(own.best.batches.flatMap(b=>b.loads).reduce((a,b)=>a+b,0),5);
    await capture("mobile");
    const [download]=await Promise.all([p.waitForEvent("download"),p.getByText("下载队友分工单").click()]);
    assert.ok(fs.readFileSync(await download.path(),"utf8").includes("spacer"));
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await el("back").click();
    assert.ok(await p.locator("#single").isVisible());
    assert.deepEqual(errors,[]);
    for(const [name,v] of Object.entries(runs)){
      if(v.best)console.log(name,[v.best.kit,v.best.full,v.best.finish,v.best.cost],[v.baseline.kit,v.baseline.finish]);
    }
    if(process.env.CAPTURE)fs.writeFileSync(path.join(process.env.CAPTURE,"team-results.json"),JSON.stringify(runs,null,2));
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
