"use strict";
function stepText(t,i,list){
  const deps=t.parts.map(k=>list[k-1].name).concat(t.after.map(k=>"工序 "+k));
  return (i+1)+" · "+t.name+"　"+t.start+"–"+t.end+" 分钟　"+(deps.length?"等 "+deps.join("、"):"可立即开始");
}
function smartButton(text,fn,kind="secondary"){
  const b=make("button",text,kind);b.type="button";b.onclick=fn;return b;
}
function smartLabel(parent,text,input){
  const l=make("label",text);l.append(input);parent.append(l);return input;
}
$("task-example").onclick=()=>{
  $("team-text").value="先用 2 号件装框 20 分钟，同时独立布线 35 分钟，不用等零件。两步都完成后用 "+(parts.length>=3?"3":"1")+" 号件联调 25 分钟。帮我按这三个工序重排。";
  if(parts.length<2)$("team-text").value="先独立布线 15 分钟，再拿 1 号件装配 30 分钟，按这两个工序排程。";
  $("team-text").focus();
};
async function propose(change){
  if(working)return;
  if(pending){teamChat.add("assistant","请先确认变更或保留原计划，再比较下一个选择。","排程工具");teamField("draft").scrollIntoView({block:"center"});return}
  lock(true);
  try{await previewTeam(makeTrial(change))}
  catch(e){teamChat.add("assistant",e.message,"排程工具")}
  finally{lock(false)}
}
function taskEditor(){
  const box=$("task-summary");box.hidden=!activeSteps.length;
  $("team-work").readOnly=!!activeSteps.length;
  box.replaceChildren(make("strong","当前按分步工时计算，单段工时和必需件标记暂不生效。"));
  activeSteps.forEach((x,i)=>box.append(make("p",(i+1)+" · "+x.name+" "+x.minutes+" 分钟，零件 "+(x.parts.join("、")||"无")+"，前置步骤 "+(x.after.join("、")||"无"))));
  box.append(smartButton("切回单段装配",()=>{activeSteps=[];taskEditor();invalidate()}));
}
new MutationObserver(taskEditor).observe($("team-list"),{childList:true});
function smartActions(out,plan){
  const box=make("section","","ideas");
  box.append(make("h3","还有哪些选择？"),make("small","样机试算，不含闭馆等待。点击后核对校内时段，确认再改。"));
  for(const a of plan.suggestions){
    const gain=plan.best.finish-a.finish;
    const b=smartButton(plan.one_trip&&a.changes.one_trip===false?"如果允许分批（仅对比）":a.label,()=>propose(a.changes));
    b.append(make("span",(a.full!=null?"取齐 "+a.full+" 分 · ":"")+"完成 "+a.finish+" 分 · ¥"+decimal(a.cost)+(gain?" · "+(gain>0?"早 ":"晚 ")+Math.abs(gain)+" 分钟":" · 同时完工")));
    box.append(b);
  }
  if(plan.best.batches.length){
    out.querySelector(".more-plan").before(box);
    out.querySelector(".team-actions").prepend(smartButton("准备学校表单",()=>openOrder(true),"primary"));
    const cal=make("details","","calibration");
    const line=make("div","","cal-fields"),machine=make("select"),pred=make("input"),actual=make("input");
    for(const b of plan.best.batches)machine.add(new Option(labelOf(b.device)+" · "+parts[b.part-1].name,b.part));
    pred.type=actual.type="number";pred.min=actual.min=1;
    machine.onchange=()=>{pred.value=Math.ceil(plan.best.batches[machine.selectedIndex].measurement.seconds/60);actual.value=""};
    machine.onchange();
    smartLabel(line,"设备与零件",machine);smartLabel(line,"原切片预测 / 分",pred);smartLabel(line,"实际打印 / 分",actual);
    cal.append(make("summary","用实测工时校准样机 · "+activeRecords.length+" 条"),
      make("p","仅填相同设备和 PLA 工艺的纯打印时间，去掉排队、换盘和暂停。按设备取实测比值的中位数，少量样本向原预测收缩。仅本标签页有效，换任务仍沿用，不改变报价。"),line);
    const err=make("p","","error");
    cal.append(smartButton("试算校准效果",()=>{
      const r={device:plan.best.batches[machine.selectedIndex].device,predicted:pred.valueAsNumber,actual:actual.valueAsNumber};
      if(![r.predicted,r.actual].every(n=>Number.isInteger(n)&&n>0&&n<=10080)||r.actual/r.predicted<.5||r.actual/r.predicted>2){err.textContent="请填正整数分钟，实测与原预测比须在 0.5–2 之间。";return}
      err.textContent="";propose({records:[...activeRecords,r].slice(-40)});
    }),err);
    if(activeRecords.length){
      cal.append(smartButton("试算不校准",()=>propose({records:[]})));
      out.querySelector(".case-name").append(make("span","　已校准 "+Object.entries(plan.factors).map(([id,f])=>labelOf(id)+" × "+f).join("、")));
    }
    out.append(cal);
  }
}
const orderDialog=document.createElement("dialog");
orderDialog.id="school-order";document.body.append(orderDialog);
document.querySelector(".campus-card").append(smartButton("准备学校表单",()=>openOrder(false)));
function openOrder(team,hint="",prefill=false){
  const dialog=orderDialog;delete dialog.dataset.draft;
  dialog.replaceChildren(smartButton("关闭",()=>dialog.close(),"quiet"),make("h2","校内打印申请草稿"));
  dialog.showModal();
  const school=schoolPlan,plan=team?teamPlan:current;
  const fail=t=>dialog.append(make("p",t,"error"));
  if(team&&!plan?.audit?.verified)return fail("请先排程并通过复核。");
  if(team&&pending)return fail("有未确认的试算，请先确定采用哪份计划。");
  if(team&&plan&&syncingSchool&&(!school||schoolTaskKey!==JSON.stringify(schoolFields()))){
    const status=make("p","正在同步工坊地点和材料，稍后自动打开草稿…");
    dialog.append(status);
    const until=Date.now()+15000;
    const check=()=>{
      if(!dialog.open||!dialog.contains(status))return;
      if(plan!==teamPlan||Date.now()>=until)return status.textContent="未能确认当前任务的校内时段。请关闭并刷新校园取件。";
      if(syncingSchool)return setTimeout(check,150);
      dialog.close();openOrder(team,hint,prefill);
    };
    return setTimeout(check,150);
  }
  if(!plan||(!team&&inputsChanged())||!school||schoolTaskKey!==JSON.stringify(schoolFields()))return fail("请先完成排程并等取件时段更新，再打开草稿。");
  // 试装排程包含以后才可能开工的余盘，本次申请只包含待试装的首件。
  const remaining=team?0:plan.input.quantity-(plan.input.progress?.accepted||0);
  const firstOnly=!team&&plan.input.fit_minutes>0&&remaining>1;
  const trialNote=firstOnly?"本次仅打印 1 件试装，余下 "+(remaining-1)+" 件待验收通过后另行申请。":"";
  const rows=team?plan.best.batches.map(b=>parts[b.part-1]):[{file:lastFile,name:$("model-name").textContent,unit:$("unit").value,qty:firstOnly?1:remaining}];
  if(!rows.length||!rows[0].qty)return fail("没有待打零件。");
  const isSample=rows.some(x=>!x.file||sampleFiles.has(x.file));
  if(isSample)dialog.append(make("p","案例预览 · 待打清单仍含内置示例，不能导出或暂存申请。请改用自己的 STL。","error"));
  if(firstOnly)dialog.append(make("p",trialNote+"试装通过后，请回到当前任务登记验收并重新排程。"));
  const brief=make("textarea");brief.value=prefill?"学创 C101，白色，孔朝上，"+(plan.one_trip?"一次取齐。":"可分批取件。"):hint;brief.placeholder="例如：学创C101，白色，孔朝上，想分批取件";brief.maxLength=400;
  smartLabel(dialog,"用一句话填写地点、颜色和工艺备注",brief);
  const tip=make("p","","micro");
  const fill=smartButton("让 DeepSeek 填草稿",async()=>{
    if(!brief.value.trim())return;
    fill.disabled=true;tip.textContent="正在读取你的要求…";
    try{
      const log=team?teamChat:singleChat;
      log.record("申请要求",brief.value.trim());
      const d=await post("/api/order-note",{brief:brief.value.trim()});
      if(!dialog.open||!dialog.contains(fill))return;
      log.record("申请草稿",JSON.stringify(d,null,2));
      const match=(e,v)=>{
        const normalize=x=>{
          const label=String(x).normalize("NFKC").replace(/\s/g,"").toLowerCase();
          return e===color?label.replace(/\(.*?\)/g,"").replace(/^随机(?:颜色|色)?$/,"随机").replace(/色$/,""):label;
        };
        const key=normalize(v),options=[...e.options].filter(o=>!o.disabled&&normalize(o.value));
        if(!key)return [];
        const exact=options.filter(o=>normalize(o.value)===key);
        if(exact.length||e===color)return exact;
        return options.filter(o=>normalize(o.value).includes(key)||key.includes(normalize(o.value)));
      };
      let missed=[];
      if(d.site){const a=match(site,d.site);if(a.length===1){site.value=a[0].value;colors()}else missed.push("地点")}
      const requested=d.color||(/(?:^|[，,、。\s])随机(?:色|颜色)?(?:$|[，,、。\s])/.test(brief.value)?"随机":"");
      if(requested){const a=match(color,requested);if(a.length===1)color.value=a[0].value;else missed.push("颜色")}
      note.value=(d.note||"").slice(0,note.maxLength);
      tip.textContent="DeepSeek 已试填，请逐项核对。"+(missed.length?missed.join("、")+"未匹配，请手动核对选项。":"")+
        (d.note?.length>note.maxLength?"备注过长，已截短，请核对。":"");update();
    }catch(e){tip.textContent=e.message}finally{fill.disabled=false}
  },"primary");
  dialog.append(fill,tip);
  const material=campusSnapshot.materials.find(m=>m.id===Number($("campus-material").value));
  if(!material)return fail("学校目录有更新，请刷新校园取件。");
  const site=make("select"),color=make("select"),note=make("textarea");
  for(const x of school.sites)if(material.colors.some(c=>c.sites.includes(x.name)))site.add(new Option(x.name,x.name));
  const preferred=$("campus-site").value||earliestSite(school)?.name;
  if(preferred&&[...site.options].some(o=>o.value===preferred))site.value=preferred;
  function colors(){color.replaceChildren();for(const c of material.colors.filter(c=>c.sites.includes(site.value)))color.add(new Option(c.name,c.name));if([...color.options].some(o=>o.value===school.color))color.value=school.color}
  colors();note.maxLength=80-trialNote.length;
  smartLabel(dialog,"打印地点",site);smartLabel(dialog,material.name+" · 材料颜色",color);
  smartLabel(dialog,firstOnly?"补充工艺备注（可空，最多 "+note.maxLength+" 字）":"工艺备注（可空）",note);
  const list=rows.map(x=>({name:x.file?.name||x.name,qty:x.qty,unit:x.unit}));
  dialog.append(make("p","学校按积分计费。若要暂停放入磁铁、螺母等嵌件，请先和工坊确认暂停层。样机估时不含人工暂停。","micro"));
  const sheet=make("pre"),status=make("p","","micro");
  function data(){return {version:1,site:site.value,material:material.name,color:color.value,note:trialNote+note.value,files:list}}
  // The downloaded JSON and the extension's temporary draft use the same format (helper/popup.js).
  function orderIssue(draft){
    if((team?teamPlan:current)!==plan||(team?pending:inputsChanged()))return "任务已变化，请关闭草稿并重新计算。";
    if(list.some(x=>!Number.isInteger(x.qty)||x.qty<1||x.qty>10))
      return "填表助手每份文件仅支持 1–10 件，本次不能导出或暂存。请先核对学校平台的数量上限，再决定分单或手动填写。";
    if(new Set(list.map(x=>x.name)).size!==list.length)
      return "文件名重复。请使用互不重名的文件，重新上传并计算后再导出或暂存。";
    if(draft.material!=="PLA"||list.some(x=>x.unit!=="mm"||!/[.]stl$/i.test(x.name)))
      return "填表助手仅支持 PLA 和毫米制 STL。请核对材料和文件单位，或在学校平台手动填写。";
    if(!draft.site||!draft.color||[draft.site,draft.color,draft.note].some(s=>s.length>100))
      return "填表助手无法使用当前地点、颜色或备注，请重新核对。";
    return "";
  }
  const issue=make("p","","error");
  issue.setAttribute("role","alert");
  const helperTip=make("p","已安装助手？保持此窗口打开，点击浏览器的起造扩展暂存草稿，再去学校页面选同名文件并点扩展填表。","micro");
  const save=smartButton("导出填表文件",()=>{
    update();
    if(dialog.dataset.draft)download(dialog.dataset.draft,"application/json","起造-校内申请.json");
  });
  function update(){
    const x=school.sites.find(s=>s.name===site.value);
    const draft=data();
    issue.textContent=isSample?"":orderIssue(draft);
    issue.hidden=!issue.textContent;
    save.disabled=helperTip.hidden=isSample||!!issue.textContent;
    if(save.disabled)delete dialog.dataset.draft;
    else dialog.dataset.draft=JSON.stringify(draft);
    sheet.textContent=[draft.site+" · "+draft.material+" · "+draft.color,...draft.files.map(x=>x.name+" × "+x.qty+" ("+x.unit+")"),draft.note].join("\n");
    status.textContent="排队 "+(x?.queue_count??"未知")+" 单。"+(school.color!==color.value?"颜色已变，请在校园取件重新核对时段。":x?.impact?campusOutcome(x):"请向工坊核实取件时间。");
  }
  site.onchange=()=>{colors();update()};note.oninput=color.onchange=update;update();
  dialog.append(sheet,issue,status,make("small","学校审核以实际用途为准。请自行选择真实文件，确认缩放、填充率和数量。起造不会下单。"));
  const actions=make("div","","team-actions");
  if(!isSample){
    dialog.append(helperTip);
    actions.append(save,uploadLink("去学校选文件 ↗"));
  }
  actions.append(smartButton("复制清单",async()=>{try{await navigator.clipboard.writeText(sheet.textContent);tip.textContent="已复制"}catch{tip.textContent="请选中清单文字复制"}}));
  dialog.append(actions, Object.assign(make("a","下载可选 Edge 填表助手（含使用说明）"),{href:"/helper.zip",download:"起造填表助手.zip"}));
  if(hint)fill.click();
}
