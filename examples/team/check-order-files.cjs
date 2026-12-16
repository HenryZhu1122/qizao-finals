// Local Qizao server with PrusaSlicer. Campus responses are fixtures. No model key needed.
const assert=require("node:assert/strict"),fs=require("node:fs/promises"),path=require("node:path");
const {createHash}=require("node:crypto"),{chromium}=require("playwright");

(async()=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge"});
  try{
    const p=await browser.newPage(),errors=[];
    p.on("pageerror",e=>errors.push(e.message));
    p.setDefaultTimeout(45000);
    const name="测试工坊",color="白色",at=new Date().toISOString();
    const sites=[{name,matches_color:true,windows:[],option:{}}];
    const materials=[{id:1,name:"PLA",colors:[{id:1,name:color,sites:[name]}]}];
    await p.route("**/api/campus",r=>{
      if(r.request().method()==="GET")return r.fulfill({json:{fetched_at:at,sites,materials}});
      const {quantity,accepted}=r.request().postDataJSON();
      return r.fulfill({json:{snapshot_at:at,sites,material:"PLA",color,remaining:quantity-accepted,
        priority_to_check:[],checkpoints:[]}});
    });
    const stl=f=>path.join(__dirname,"../../qizao/web",f+".stl");
    const frame=stl("frame-opening-9mm"),next=stl("frame-opening-11mm"),spacer=stl("spacer");
    const digest=createHash("sha256").update(await fs.readFile(next)).digest("hex").slice(0,12);
    const dialog=p.locator("#school-order"),save=dialog.getByText("导出填表文件",{exact:true});
    const close=()=>dialog.getByText("关闭",{exact:true}).click();
    async function order(){
      await p.waitForFunction(()=>!busy&&!working&&!syncingSchool&&schoolPlan&&schoolTaskKey===JSON.stringify(schoolFields()));
      await p.getByRole("button",{name:"准备学校表单"}).click();
      await dialog.locator("pre").waitFor();
      return dialog.getAttribute("data-draft");
    }
    async function previewOnly(){
      assert.equal(await order(),null);
      assert.match(await dialog.innerText(),/案例预览/);
      assert.ok(!await save.isVisible());
      await close();
    }
    async function run(button="#run",endpoint="plan"){
      const [r]=await Promise.all([p.waitForResponse(r=>r.url().endsWith("/api/"+endpoint)),p.click(button)]);
      assert.ok(r.ok(),await r.text());
      await p.waitForFunction(()=>!busy&&!working);
    }
    async function download(button){
      const [file]=await Promise.all([p.waitForEvent("download"),button.click()]);
      return fs.readFile(await file.path(),"utf8");
    }
    await p.goto(process.argv[2]||"http://127.0.0.1:8796/");
    await p.waitForSelector(".mini-times");
    await p.click('nav a[href="#desk"]');
    await run("#try-fit");await previewOnly();
    await p.click("#trial-pass");await p.fill("#minutes","600");await p.fill("#spent","4");
    await run();await previewOnly();
    await run("#try-fit");await p.click("#manual-fit");await p.click("#try-new");
    await p.check("#revision-confirm");await run("#revision-run","revision");await previewOnly();

    // The same file name supplied through the picker must work as a user upload.
    await p.setInputFiles("#unified",frame);
    await p.fill("#minutes","1200");await p.fill("#quantity","11");await run();
    assert.equal(await order(),null);
    assert.match(await dialog.innerText(),/1–10 件/);
    assert.ok(await save.isDisabled());await close();
    await p.check("#fit");await run();
    assert.equal(JSON.parse(await order()).files[0].qty,1);await close();
    await p.click("#trial-pass");await p.fill("#minutes","1000");await p.fill("#spent","4");
    await run();
    const draft=JSON.parse(await order());
    assert.equal(draft.files[0].qty,10);
    assert.deepEqual(JSON.parse(await download(save)),draft);await close();

    await p.setInputFiles("#unified",[frame,spacer]);
    await p.fill("#team-name-1","定位环");
    await run("#team-run","team");
    await p.click("#team-revise");await p.setInputFiles("#team-new-file",next);
    await p.check("#team-new-confirm");await run("#team-new-preview","team");
    await run("#team-apply","team");
    const updated=JSON.parse(await order());
    assert.ok(updated.files.some(x=>x.name===path.basename(next)&&x.qty===1));await close();
    const text=await download(p.getByText("下载队友分工单",{exact:true}));
    for(const key of ["定位环 × 1",path.basename(next),digest])assert.ok(text.includes(key),key);
    assert.ok(!text.includes(path.basename(frame)));

    const same=await Promise.all([frame,spacer].map(async f=>({name:"same.stl",mimeType:"model/stl",buffer:await fs.readFile(f)})));
    await p.setInputFiles("#unified",same);await run("#team-run","team");
    assert.equal(await order(),null);
    assert.match(await dialog.innerText(),/互不重名/);assert.ok(await save.isDisabled());await close();

    await p.reload();await p.waitForSelector(".mini-times");
    await run("#team-demo","team");
    if(await p.isVisible("#walk-end"))await p.click("#walk-end");
    await p.getByText("修改清单和排队时间",{exact:true}).click();
    const [chooser]=await Promise.all([p.waitForEvent("filechooser"),p.click("#team-add")]);
    await chooser.setFiles(next);
    await run("#team-run","team");await previewOnly();
    await p.click("#report-event");
    for(const i of [1,2,3])await p.fill("#received-"+i,"2");
    await p.check("#event-confirm");await run("#event-run","team");await run("#team-apply","team");
    assert.deepEqual(JSON.parse(await order()).files,[{name:path.basename(next),qty:1,unit:"mm"}]);
    assert.deepEqual(errors,[]);
    console.log("通过：内置文件来源、重名和件数限制、验收后余件、换版分工单、混合清单。");
  }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
