"use strict";

const schoolUpload="https://make.sjtu.edu.cn/thdprint/upload";
const localClock=new Intl.DateTimeFormat("zh-CN",{hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"Asia/Shanghai"});
const shortTime=s=>localClock.format(new Date(s));
const dayTime=s=>campusClock.format(new Date(s)).slice(0,-3);
function uploadLink(title){
  return Object.assign(make("a",title),{href:schoolUpload,target:"_blank",rel:"noopener"});
}

function routeFiles(files){
  if(!files.length||working||busy||$("job").inert)return;
  if(files.length>5||files.some(f=>!f.name.toLowerCase().endsWith(".stl")||f.size>2097152)
      ||files.reduce((n,f)=>n+f.size,0)>2.9*1048576){
    $("drop-note").textContent="请选择 1–5 份 STL，每份不超过 2 MiB，合计不超过 2.9 MiB。";
    return;
  }
  openView("work");
  const multi=files.length>1;
  const target=$(multi?"team-files":"file");
  if(multi) target.dataset.mode="replace";
  else {
    if(!$("team").hidden)teamMode(false);
    HTMLFormElement.prototype.reset.call($("job"));
    $("quantity").value=1;
    $("quantity").dispatchEvent(new Event("input",{bubbles:true}));
  }
  const transfer=new DataTransfer();
  for(const f of files)transfer.items.add(f);
  target.files=transfer.files;
  target.dispatchEvent(new Event("change",{bubbles:true}));
  $("drop-note").textContent="已载入 "+files.length+" 份文件。请在工作台确认单位、件数和截止时间。";
  if(!multi)window.scrollTo(0,0);
}
$("upload-all").onclick=()=>$("unified").click();
$("unified").onchange=e=>{routeFiles([...e.target.files]);e.target.value=""};
const dropArea=$("drop");
dropArea.ondragover=e=>{e.preventDefault();dropArea.classList.add("drag")};
dropArea.ondragleave=e=>{if(!dropArea.contains(e.relatedTarget))dropArea.classList.remove("drag")};
dropArea.ondrop=e=>{e.preventDefault();dropArea.classList.remove("drag");routeFiles([...e.dataTransfer.files])};
$("pulse").onclick=()=>syncSchool();

function paintCampus(snapshot,earlier){
  const list=$("locations");
  list.replaceChildren();
  if(!snapshot){
    $("campus-clock").textContent="暂时无法同步";
    list.append(uploadLink("直接查看学校打印页面 ↗"));
    return;
  }
  const phase={term:"学期内",break:"寒暑假"}[snapshot.calendar];
  $("campus-clock").textContent=(phase?phase+"　·　":"")+shortTime(snapshot.fetched_at)+" 更新";
  for(const site of snapshot.sites){
    const card=make("article","","place");
    const open=site.next_open&&Date.parse(site.next_open)<=Date.parse(snapshot.fetched_at);
    const title=make("div","","place-title");
    title.append(make("h3",site.name),make("span",open?"开放至 "+shortTime(site.close):
      site.next_open?dayTime(site.next_open)+" 开放":"时段待确认",open?"open":"closed"));
    const counters=make("div","","counts");
    for(const [name,count] of [["排队",site.queue_count],["加工中",site.processing_count]]){
      const stat=make("div");
      stat.append(make("span",name),make("b",count??"—"),make("span","单"));
      counters.append(stat);
    }
    const delta=site.queue_count-earlier?.sites.find(r=>r.name===site.name)?.queue_count;
    if(delta)counters.append(make("small","排队 "+(delta>0?"+":"")+delta));
    const colors=snapshot.materials.find(m=>m.name==="PLA")?.colors.filter(c=>c.sites.includes(site.name))||[];
    const row=make("div","","place-bottom");
    const action=make("button","查取件时间 →","quiet");
    action.onclick=()=>{
      openView("pickup");
      if(!$("campus-options").children.length)syncSchool();
      $("campus-live-title").scrollIntoView({block:"start"});
      const match=[...document.querySelectorAll(".live-site")].find(s=>s.querySelector("h3").textContent===site.name);
      if(match){match.tabIndex=-1;match.focus({preventScroll:true})}
    };
    row.append(make("span",colors.length===1?"PLA · "+colors[0].name.split("（")[0]:colors.length?"PLA · "+colors.length+" 种颜色选项":"查看可用材料"),action);
    card.append(title,counters,make("p",site.address||site.name),row);
    list.append(card);
  }
}

const dueDialog=$("due-dialog"),dueField=$("due-date");
let dueTarget;
const beijingLocal=minutes=>new Date(Date.now()+(minutes+480)*60000).toISOString().slice(0,16);
for(const btn of document.querySelectorAll("[data-due]")){
  btn.onclick=()=>{
    dueTarget=$(btn.dataset.due);
    dueField.min=beijingLocal(2);
    dueField.max=beijingLocal(10080);
    dueField.value=beijingLocal(Math.min(10080,(dueTarget.valueAsNumber||240)+1));
    dueField.setCustomValidity("");
    dueDialog.showModal();
  };
}
$("due-cancel").onclick=()=>dueDialog.close();
dueField.oninput=()=>dueField.setCustomValidity("");
$("due-form").onsubmit=e=>{
  e.preventDefault();
  const minutes=Math.floor((Date.parse(dueField.value+":00+08:00")-Date.now())/60000);
  if(!(minutes>=1&&minutes<=10080)){
    dueField.setCustomValidity("请选择未来 1 分钟至 7 天内的时间。");
    dueField.reportValidity();return;
  }
  dueDialog.close();
  dueTarget.value=minutes;
  dueTarget.dispatchEvent(new Event("input",{bubbles:true}));
  dueTarget.focus();
};

function pickupCalendar(site,plan){
  const stamp=x=>new Date(x).toISOString().replace(/[-:]/g,"").split(".")[0]+"Z";
  const esc=x=>x.replace(/\\/g,"\\\\").replace(/\r\n?|\n/g,"\\n").replace(/([,;])/g,"\\$1");
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Qizao//Pickup//ZH","CALSCALE:GREGORIAN"];
  const events=new Map();
  for(const w of site.windows){
    if(w.status!=="overlap")continue;
    if(!events.has(w.from))events.set(w.from,[]);
    events.get(w.from).push(w.label);
  }
  for(const [start,labels] of events){
    lines.push("BEGIN:VEVENT","UID:"+crypto.randomUUID()+"@qizao","DTSTAMP:"+stamp(Date.now()),
      "DTSTART:"+stamp(start),"DTEND:"+stamp(Date.parse(start)+plan.pickup_minutes*60000),
      "SUMMARY:起造 · 核对"+labels.join("与")+"取件（预计）","LOCATION:"+esc(site.address||site.name),
      "DESCRIPTION:请先确认工坊已完成加工。此为计划提醒，未预约或下单。",
      "URL:"+schoolUpload,"STATUS:TENTATIVE","END:VEVENT");
  }
  lines.push("END:VCALENDAR","");
  // iCalendar folds lines at 75 octets, never inside a UTF-8 character.
  const encoder=new TextEncoder();
  return lines.map(line=>{
    let n=0,out="";
    for(const char of line){
      const len=encoder.encode(char).length;
      if(n+len>75){out+="\r\n ";n=1}
      out+=char;n+=len;
    }
    return out;
  }).join("\r\n");
}

function appendPickupActions(card,plan,site){
  if(!plan.remaining)return;
  const actions=make("div","","pickup-actions");
  if(!site.matches_color && site.option.color_id!==undefined){
    if(!$("team").hidden){
      const change=make("button","换成"+site.option.color+"复查","secondary");
      change.onclick=()=>{$("campus-color").value=site.option.color_id;syncSchool()};
      actions.append(change);
    }
  }else if(site.eligible_to_check && Object.keys(schoolFields().ready_after||{}).length){
    const calendar=make("button","导出取件日历","secondary");
    calendar.onclick=()=>{
      if(plan!==schoolPlan||syncingSchool||schoolTaskKey!==JSON.stringify(schoolFields())
          ||site.windows.some(w=>Date.parse(w.from)<Date.now()-60000)){
        calendar.textContent="时间有变化，正在更新";
        syncSchool();return;
      }
      download(pickupCalendar(site,plan),"text/calendar;charset=utf-8","起造-预计取件.ics");
    };
    actions.append(calendar);
  }
  if(site.matches_color){
    const copy=make("button","复制工坊询单","secondary");
    const early=site.windows.filter(w=>w.parts?.length);
    const message=["您好，想咨询"+site.name+"的 3D 打印服务。",plan.material+" / "+plan.color+"，还需加工 "+plan.remaining+" 件。",
      ...early.map(w=>w.label+"希望在 "+dayTime(w.to)+" 前拿到。"),
      ...plan.checkpoints.map(p=>p.label+"希望在 "+dayTime(p.due)+" 前拿到。"),
      early.length||plan.checkpoints.length>1?"请问能否分批取件，换盘是否需要重新排队？":"请问预计什么时候能取齐？"].join("\n");
    copy.onclick=async()=>{
      if(plan!==schoolPlan||syncingSchool)return;
      try{await navigator.clipboard.writeText(message);copy.textContent="已复制，未发送"}
      catch{
        const area=make("textarea");area.value=message;area.readOnly=true;
        area.setAttribute("aria-label","询单内容");area.rows=5;card.append(area);area.select();
      }
    };
    actions.append(copy,uploadLink("学校下单 ↗"));
  }
  if(actions.childNodes.length)card.append(actions);
}

function openView(v){
  document.body.dataset.view=v;
  $("view-title").textContent=v==="pickup"?"校园取件":"当前任务";
  window.scrollTo(0,0);
}
document.addEventListener("click",e=>{
  const a=e.target.closest("a,button");
  if(!a)return;
  const ref=a.getAttribute("href");
  if(["#start","#desk","#campus","#campus-live-title"].includes(ref)){
    e.preventDefault();
    openView(ref==="#start"?"home":ref==="#desk"?"work":"pickup");
    if(ref==="#campus-live-title")document.querySelector(".campus-live").scrollIntoView();
  }
  if(["team-demo","try-fit","use-own","resume-team"].includes(a.id))openView("work");
},true);
$("start").prepend(document.querySelector(".path"));
const shortcuts=make("div","","quick-start");
const fitShortcut=make("button","试试首件换版 →","quiet");
fitShortcut.onclick=()=>$("try-fit").click();
shortcuts.append(make("span","首件装不上？"),fitShortcut);
$("drop").after(shortcuts);
const backToPlan=make("button","收起清单","quiet");
backToPlan.type="button";
backToPlan.id="close-list";
backToPlan.onclick=()=>$("team").classList.remove("editing");
$("team-back").before(backToPlan);
const job=$("job");
job.querySelector(".brief-pane").before(job.querySelector(".fields"),job.querySelector("[data-due]"));
$("run").before(job.querySelector(".adjust"));
const assistantPane=job.querySelector(".brief-pane");
$("result").after(assistantPane);
$("quick-run").onclick=()=>job.requestSubmit();
const quickRun=$("quick-run");
const stack=matchMedia("(max-width:850px)");
function placeQuickRun(){
  if(stack.matches)job.querySelector("[data-due]").after(quickRun);
  else $("result").after(quickRun);
}
stack.addEventListener("change",placeQuickRun);
placeQuickRun();
