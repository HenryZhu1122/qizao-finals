// Run against an authorized URL. With --model this makes two live requests.
const assert=require("node:assert/strict");
const {chromium}=require("playwright");
const path=require("node:path");
(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge"});
  try{
    const p=await browser.newPage({viewport:{width:1366,height:900}});
    const errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.setDefaultTimeout(25000);
    const open=async(id,files)=>{
      const [chooser]=await Promise.all([p.waitForEvent("filechooser"),p.click(id)]);
      await chooser.setFiles(files.map(f=>path.resolve(__dirname,"../../qizao/web/"+f+".stl")));
    };
    const request=async(id,api)=>{
      const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/api/"+api),{timeout:90000}),p.click(id)]);
      assert.ok(r.ok(),await r.text());
      return r.json();
    };
    const synced=()=>p.waitForFunction(()=>!syncingSchool&&schoolPlan&&schoolFields().ready_after?.["全量"]>0);
    await p.goto(process.argv[2]||"http://127.0.0.1:8796");
    await p.waitForSelector("#locations .place");
    await p.waitForSelector(".mesh-size",{state:"attached"});
    await open("#upload-all",["frame-opening-9mm"]);
    await p.waitForFunction(()=>checkedModel&&document.querySelector('#file').files.length&&document.querySelector("#mesh-check").textContent.includes("28"));
    assert.equal(await p.inputValue("#quantity"),"1");
    await p.click("[data-due=minutes]");
    await p.fill("#due-date",await p.evaluate(()=>beijingLocal(481)));
    await p.click("#due-dialog .primary");
    assert.ok([479,480].includes(Number(await p.inputValue("#minutes"))));
    await request("#run","plan");await synced();
    const ready=await p.evaluate(()=>[schoolFields().ready_after["全量"],current.routes.find(x=>x.id===selected).upper_minutes]);
    assert.equal(ready[0],ready[1]);
    await p.fill("#quantity","3");
    assert.ok(!await p.isVisible("#result"));
    await p.waitForSelector("#quick-run");
    assert.match(await p.innerText("#quote-brief"),/3 件/);
    assert.ok(await p.isDisabled("#export"));
    const revised=await request("#quick-run","plan");
    assert.equal(revised.input.quantity,3);
    await p.waitForSelector("#result .recommend");
    assert.ok(!await p.isVisible("#quote-brief"));
    await p.click(".wordmark");
    await open("#upload-all",["spacer","frame-opening-11mm"]);
    await p.waitForSelector("#team-name-2");
    assert.equal(await p.inputValue("#team-name-1"),"spacer");
    await p.click(".wordmark");
    p.once("dialog", async dialog=>{
      assert.equal(dialog.type(),"confirm");
      assert.match(dialog.message(),/替换当前多零件清单/);
      await dialog.accept();
    });
    await request("#team-demo","team");await synced();
    assert.equal(await p.evaluate(()=>teamPlan.best.finish),217);
    assert.ok(await p.evaluate(()=>schoolPlan.sites.some(s=>s.matches_color&&s.windows.length===2)));
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await p.uncheck("#team-off_b");await p.fill("#team-wait_b","120");
    await request("#team-run","team");await synced();
    if(process.argv.includes("--model")){
      await p.fill("#team-text","如果工坊只能一次取齐呢？帮我试算。");
      const draft=await request("#team-ask","team-draft");
      assert.equal(draft.changes.one_trip,true);
      await p.waitForSelector("#team-apply");
      assert.match(await p.locator("#team-draft").innerText(),/开放时段|还需确认/);
      assert.equal(await p.isChecked("#team-one_trip"),false);
      await request("#team-apply","team");await synced();
      console.log("Model",draft.model,"one_trip",draft.changes.one_trip);
      await p.fill("#team-text","按当前学校开放时段，我该去哪取？有没有赶得上的地点？");
      const answer=await request("#team-ask","team-draft");
      console.log(answer.model,answer.answer);
      assert.equal(answer.check_pickup,true);
      assert.match(answer.answer,/已考虑闭馆|核实取件时段/);
    }else{
      await p.getByText("修改清单和排队时间",{exact:true}).click();
      await p.check("#team-one_trip");await request("#team-run","team");await synced();
    }
    assert.deepEqual(await p.evaluate(()=>[teamPlan.best.kit,teamPlan.best.finish,schoolPlan.checkpoints.length]),[176,236,1]);
    await p.setViewportSize({width:390,height:844});
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    await p.fill("#team-minutes","4800");
    await request("#team-run","team");await synced();
    await p.click(".team-pickup a");
    const cal=p.getByText("导出取件日历").first();
    if(await cal.count()){
      const [file]=await Promise.all([p.waitForEvent("download"),cal.click()]);
      const ics=require("fs").readFileSync(await file.path(),"utf8");
      assert.match(ics,/BEGIN:VEVENT/);
      assert.ok(ics.split("\r\n").every(line=>Buffer.byteLength(line)<=75));
      console.log("Calendar verified");
    }
    assert.ok(await p.evaluate(()=>document.body.scrollWidth<=innerWidth+1));
    assert.deepEqual(errors,[]);
    console.log("Campus, uploads, deadline and one-trip plan passed");
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
