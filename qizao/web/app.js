const $ = id => document.getElementById(id);
const labels = {fits:"情景内可行", blocked:"超出约束", uncertain:"依赖实际排队"};
let current = null;
let busy = false;
let history = [];
let selected = null;
let campusSnapshot = null;
let schoolPlan = null;
let syncingSchool = false;
let schoolTaskKey = "";
let schoolDeadlineAnchor = null;
let confirmedUpdate = null;
let checkedModel = null;
let checkVersion = 0;
let slicerReady = false;
let trialFile = null;
// Track provenance on each File. Clearing the trial UI or copying a team row must not relabel an example.
const sampleFiles = new WeakSet();

let previewSequence = 0;

// Keep separate, in-memory conversations. A new upload must not inherit another job's chat.
function conversationLog(id){
  const view=$(id);
  const messages=[],history=[];
  function record(label,text){
    history.push(new Date().toLocaleString("zh-CN",{hour12:false})+"　"+label+"\r\n"+text);
  }
  const save=make("button","导出记录","quiet");
  save.type="button";save.id=id+"-save";
  save.title="下载本页当前任务的对话和结果，分享前请检查个人信息";
  $(id.replace("-log","-clear")).before(save);
  save.onclick=()=>{
    const team=id==="team-log";
    const snapshot=team?[teamPlan?trialSummary(teamPlan):"尚未排程",teamField("draft").innerText]:
      [$("result").innerText,$("assist-status").innerText];
    const rows=["起造 · "+(team?"队伍":"单件")+"任务记录（本页，分享前请检查个人信息）",...history,"导出时页面结果",...snapshot];
    download("\uFEFF"+rows.join("\r\n\r\n"),"text/plain;charset=utf-8","起造-"+id+"-"+Date.now()+".txt");
  };
  return {
    record,
    clear(){history.length=messages.length=0;view.replaceChildren()},
    recent(){return messages.slice(-8).map(({role,text})=>({role,text:text.slice(0,380)}))},
    add(role,text,label="起造"){
      if(!text)return;
      record(role==="user"?"我":label,text);
      messages.push({role,text});
      const bubble=make("article","",role==="user"?"mine":"");
      bubble.append(make("strong",role==="user"?"我":label),make("p",text));
      view.append(bubble);
      if(messages.length>32){messages.shift();view.firstElementChild.remove()}
      view.scrollTop=view.scrollHeight;
    }
  };
}
const singleChat=conversationLog("single-log");
$("single-clear").onclick=()=>{
  singleChat.clear();
  $("brief").value="";
  $("assist-status").hidden=true;
};
function singleContext(){
  const info={fields:formInputs()};
  if(current&&!inputsChanged()){
    const r=current.routes.find(route=>route.id===selected);
    info.size=current.mesh.size;
    info.opening=current.mesh.opening;
    info.insert_mm=$("tab-width").valueAsNumber||null;
    info.revision=current.revision?.comparison;
    if(r) info.route={name:r.name,cost:r.cost,upper_minutes:r.upper_minutes,
      first_upper:r.first_upper,plates:r.tracks.map(t=>t.batches.map(b=>b.pieces)),
      comparison:r.fit_comparison,margin:r.delay_margins,outcome:r.outcome};
    if(r?.fit_comparison){
      info.试装对照=fitNote(r,current.input.fit_minutes);
      if(r.fit_comparison.bulk_first===current.input.quantity)
        info.首件比整盘早几分钟=r.fit_comparison.bulk_minutes-r.tracks[0].batches[0].latest_end;
    }
  }
  return {recent:singleChat.recent(),current:info};
}
function chatEnter(input,button){
  $(input).addEventListener("keydown",event=>{
    if(event.key==="Enter"&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){
      event.preventDefault();
      if(!$(button).disabled)$(button).click();
    }
  });
}
chatEnter("brief","ask-agent");
$("chat-jump").onclick=()=>{
  const single=$("team").hidden;
  const input=$(single?"brief":"team-text");
  input.scrollIntoView({block:"center"});
  input.focus({preventScroll:true});
};

function make(tag, value = "", cls = "") {
  const el = document.createElement(tag);
  el.textContent = value;
  if (cls) el.className = cls;
  return el;
}

function decimal(n) {
  return n.toFixed(2);
}

const campusClock = new Intl.DateTimeFormat("zh-CN",{
  timeZone:"Asia/Shanghai",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",second:"2-digit",
  hour12:false
});

function setOptions(select, rows, previous){
  select.replaceChildren(...rows.map(row=>{
    const option = make("option",row.name);
    option.value=row.id;
    return option;
  }));
  if(rows.some(row=>String(row.id)===previous)) select.value=previous;
  select.disabled=!rows.length;
}

function refreshColors(previous=$("campus-color").value){
  const selected = campusSnapshot.materials.find(row=>row.id===Number($("campus-material").value));
  setOptions($("campus-color"),selected?.colors||[],previous);
}

function schoolFields(){
  if(!$("team").hidden) return teamSchoolFields();
  const {quantity,minutes,milestone,progress} = formInputs();
  const route=current&&!inputsChanged()?current.routes.find(r=>r.id===selected):null;
  const ready_after=route?{"全量":route.upper_minutes,...(milestone&&Number.isFinite(route.first_upper)?{"首批":route.first_upper}:{})}:{};
  return {quantity,minutes,milestone,accepted:progress?.accepted ?? 0,ready_after};
}

function schoolRequest(inputs=schoolFields()){
  return {...inputs,deadline_anchor:schoolDeadlineAnchor,material_id:Number($("campus-material").value),
    color_id:Number($("campus-color").value),period:$("campus-period").value,
    pickup_minutes:$("team").hidden?$("campus-pickup").valueAsNumber:Math.max(1,teamField("pickup").valueAsNumber)};
}

function schoolAlternative(planned, site){
  if(!$("team").hidden) return null;
  const option=site.option;
  if(!Object.keys(option).length) return null;
  const row=make("div","","live-alternative");
  const changes=[];
  if(option.color_id!==undefined) changes.push(`改用 ${option.color}`);
  for(const [key,label] of [["first_minutes","首批"],["minutes","全量"]]){
    const window=site.windows.find(x=>x.label===label);
    if(option[key]!==undefined && window?.next_from) {
      changes.push(`${label}至少顺延 ${window.minimum_extra} 分钟，下一标注开放时段从 ${campusClock.format(new Date(window.next_from))} 开始`);
    }
  }
  const apply=make("button","按此调整复算","secondary");
  apply.type="button";
  apply.addEventListener("click",()=>{
    if(busy || syncingSchool || schoolPlan!==planned || schoolTaskKey!==JSON.stringify(schoolFields())) return;
    if(option.color_id!==undefined) $("campus-color").value=String(option.color_id);
    if(option.first_minutes!==undefined) $("first-minutes").value=option.first_minutes;
    if(option.minutes!==undefined) $("minutes").value=option.minutes;
    schoolTaskKey=JSON.stringify(schoolFields());
    if(current) status("已更新任务条件。下方本地切片仍显示上一次结果，可重新计算。");
    syncSchool();
  });
  row.append(make("p",changes.join("。")+"。","micro"),apply);
  return row;
}

function showSchoolSites(snapshot, planned){
  const options = $("campus-options");
  const note = planned ? make("p",planned.remaining
    ? planned.priority_to_check.length ? `优先联系 ${planned.priority_to_check.join("、")}确认工期`
      : "暂无明确推荐，请核对颜色、取件时段和排队信息。"
    : "全部件数已验收，无需新增加工。","slot-note") : null;
  const cards = make("div","","campus-site-list");
  const official = planned ? make("p",
    `学校目录 ${planned.material} · ${planned.color}${Number.isFinite(planned.unit_points)?` · 材料价目 ${planned.unit_points} 积分/g`:""}`,
    "micro") : null;
  const earlier = campusSnapshot;
  for(const site of planned?.sites ?? snapshot.sites){
    const preferred = planned?.priority_to_check.includes(site.name);
    const card = make("article","","live-site"+(preferred?" preferred":""));
    card.append(make("h3",site.name));
    if(site.address)card.append(make("p",site.address,"micro"));
    const previous = earlier?.sites.find(row=>row.name===site.name);
    const change = previous && Number.isInteger(previous.queue_count) && Number.isInteger(site.queue_count)
      ? site.queue_count-previous.queue_count : 0;
    card.append(make("p",`排队 ${site.queue_count??"未返回"} · 正在加工 ${site.processing_count??"未返回"}${change?` · 排队数较上次 ${change>0?"+":""}${change}`:""}`));
    if(planned && !site.matches_color) {
      card.append(make("p","学校目录当前不支持这项材料和颜色。","micro"));
      if(site.other_colors.length) card.append(make("p",`可用颜色 ${site.other_colors.join("、")}`,"micro"));
    }
    const windowLabels = {verify:"开放时间需向工坊确认",overlap:"期限前有可用取件窗口",
      closed_before_due:"期限前没有足够的取件窗口",deadline_passed:"预计赶不上截止时间"};
    if(planned && site.matches_color) {
      if(site.impact){
        const m=site.impact.margin;
        card.append(make("p","计入开放时间 · 最早 "+dayTime(site.impact.finish_at)+" 全队完成，"+
          (m<0?"超时 "+(-m)+" 分钟":"余 "+m+" 分钟"),m<0?"error":"available"));
      }
      for(const window of site.windows) {
        const due = planned.checkpoints.find(point=>point.label===window.label)?.due;
        const overlap=window.next_from?" · 下次可核对 "+campusClock.format(new Date(window.next_from)):window.from ? `（${campusClock.format(new Date(window.from))} 至 ${campusClock.format(new Date(window.to))}）` : "";
        card.append(make("p",`${window.label}${due?`截止 ${campusClock.format(new Date(due))}`:""} · ${windowLabels[window.status]}${overlap}`,"micro"));
      }
      if(site.eligible_to_check && planned.remaining){
        const pick = make("button","设为意向取件点","secondary");
        pick.type="button";
        pick.addEventListener("click",()=>{
          $("campus-site").value=site.name;
          pick.textContent="已设为意向取件点";
        });
        if($("campus-site").value===site.name)pick.textContent="已设为意向取件点";
        pick.addEventListener("click",()=>{for(const other of cards.querySelectorAll(".pick-place"))if(other!==pick)other.textContent="设为意向取件点"});
        pick.classList.add("pick-place");
        card.append(pick);
      }
    }
    if(planned) {
      appendPickupActions(card,planned,site);
      const alternative=schoolAlternative(planned,site);
      if(alternative) card.append(alternative);
    }
    if(site.hours) {
      const detail = make("details","","micro");
      detail.append(make("summary","学校标注的开放时间"),make("p",site.hours));
      card.append(detail);
    }
    cards.append(card);
  }
  if(!planned?.sites.some(s=>s.name===$("campus-site").value && s.eligible_to_check)) $("campus-site").value="";
  const based=planned && Object.keys(schoolFields().ready_after||{}).length;
  const reason=make("p",based?"按所选排法的预计完工时刻和取件预留推演。日历仅作提醒，下单后请按校方通知更新。":"尚未计入加工时长，仅比较开放时段。","basis");
  options.replaceChildren(...(note?[reason,note,official]:[]),cards);
}

async function syncSchool(){
  if(syncingSchool){schoolRefreshPending=true;return}
  syncingSchool=true;
  $("campus-refresh").disabled=true;
  const label=$("campus-freshness");
  label.className="micro";
  label.textContent="正在读取学校的目录和队列…";
  try {
    const response=await fetch("/api/campus");
    const fresh=await response.json();
    if(!response.ok) throw new Error(fresh.error);
    paintCampus(fresh,campusSnapshot);
    const unplannedTeam=!$("team").hidden && !teamPlan;
    const inputs=schoolFields();
    const key=JSON.stringify(inputs);
    if(key!==schoolTaskKey){
      schoolTaskKey=key;
      schoolDeadlineAnchor=$("team").hidden?(current&&!inputsChanged()?current.generated_at:new Date().toISOString()):teamPlan?.generated_at;
    }
    const previousMaterial=$("campus-material").value || String(fresh.materials.find(row=>row.name==="PLA")?.id ?? "");
    const previousColor=$("campus-color").value;
    setOptions($("campus-material"),fresh.materials,previousMaterial);
    const material=fresh.materials.find(row=>row.id===Number($("campus-material").value));
    const defaultColor=material?.colors?.find(c=>c.name.startsWith("随机"));
    setOptions($("campus-color"),material?.colors||[],$("campus-material").value===previousMaterial&&previousColor?previousColor:String(defaultColor?.id??""));
    const previousSite=$("campus-site").value;
    setOptions($("campus-site"),[{id:"",name:"待与工坊确认"},...fresh.sites.map(site=>({id:site.name,name:site.name}))],previousSite);
    const selection = [$("campus-material").value,$("campus-color").value,$("campus-period").value,$("campus-pickup").value];
    let planned=null, invalid="";
    if(unplannedTeam) invalid="先运行排盘，才能核对取件窗口。";
    else if(inputs.quantity && inputs.minutes && selection[0] && selection[1]){
      try {
        planned=await post("/api/campus",schoolRequest(inputs));
      } catch(error) {
        invalid=error.message;
      }
    } else invalid="请补齐件数和期限以比较取件地点。";
    if(key!==JSON.stringify(schoolFields()) || selection[0]!==$("campus-material").value
        || selection[1]!==$("campus-color").value || selection[2]!==$("campus-period").value
        || selection[3]!==$("campus-pickup").value) {
      planned=null;
      invalid="任务条件已改动，请重新规划。";
    }
    if(planned && planned.snapshot_at!==fresh.fetched_at) {
      schoolRefreshPending=true;
      return;
    }
    showSchoolSites(fresh,planned);
    if(!$("team").hidden && teamPlan) showTeamSites(planned,invalid);
    campusSnapshot=fresh;
    schoolPlan=planned;
    $("campus-export").disabled=!planned;
    const version=planned?.snapshot_at ?? fresh.fetched_at;
    label.textContent=`学校数据读取于 ${campusClock.format(new Date(version))} · 页面可见时每分钟复查${invalid?` · ${invalid}`:""}`;
  } catch(error) {
    schoolPlan=null;
    if(!$("team").hidden && teamPlan) showTeamSites(null,"暂时无法核对学校取件窗口，请联系工坊。");
    $("campus-export").disabled=true;
    $("campus-options").replaceChildren();
    campusSnapshot=null;
    paintCampus(null);
    $("campus-site").replaceChildren(new Option("待与工坊确认",""));
    label.textContent=error.message || "无法读取学校数据。";
    label.className="micro error";
  } finally {
    syncingSchool=false;
    $("campus-refresh").disabled=false;
    if(schoolRefreshPending) {
      schoolRefreshPending=false;
      syncSchool();
    }
  }
}

// One random first-party token per browser profile. No extra tracking requests.
function usageHeaders(){
  try{
    if(navigator.webdriver || navigator.doNotTrack==="1" || navigator.globalPrivacyControl ||
       localStorage.getItem("qizao-no-count")==="1")return {};
    const name="qizao-visit";
    let token=localStorage.getItem(name);
    if(!/^[a-f0-9]{32}$/.test(token||"")){
      token=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,"0")).join("");
      localStorage.setItem(name,token);
    }
    return {"X-Qizao-Visit":token};
  }catch{return {}}
}
async function post(url, data,preview=false) {
  const response = await fetch(url, {method:"POST",headers:{"Content-Type":"application/json",...(preview||url==="/api/inspect"||url==="/api/campus"?{}:usageHeaders())},body:JSON.stringify(data)});
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "请求失败，请重试。");
  return payload;
}

function toBase64(file) {
  if (file.size > 2 * 1024 * 1024) throw new Error("STL 文件应小于 2 MiB。");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(",")[1]);
    reader.onerror = () => reject(new Error("文件读取失败。"));
    reader.readAsDataURL(file);
  });
}

function modelPreview(mesh) {
  const svgNamespace = "http://www.w3.org/2000/svg";
  const preview = document.createElementNS(svgNamespace,"svg");
  preview.setAttribute("viewBox","0 0 560 200");
  preview.setAttribute("class","mesh");
  preview.setAttribute("role","img");
  preview.setAttribute("aria-label",`STL 网格预览，${mesh.preview.length} 个三角面`);
  function project([x,y,z]) {
    return [(x-y)*0.87,(x+y)*0.4-z*0.82,(x+y)*0.82+z*0.8];
  }
  const faces = mesh.preview.map(face=>face.map(project));
  const projected = faces.flat();
  const [xmin,ymin] = [0,1].map(axis=>Math.min(...projected.map(p=>p[axis])));
  const [xmax,ymax] = [0,1].map(axis=>Math.max(...projected.map(p=>p[axis])));
  const scale = Math.min(470/(xmax-xmin),146/(ymax-ymin));
  const depth = face=>face.reduce((sum,p)=>sum+p[2],0);
  faces.sort((a,b)=>depth(a)-depth(b));
  preview.setAttribute("stroke","#a12434");
  preview.setAttribute("stroke-width","1.6");
  preview.setAttribute("fill",mesh.faces === mesh.preview.length ? "#f4d8d1" : "#dc8d832e");
  for(const face of faces) {
    const polygon = document.createElementNS(svgNamespace,"polygon");
    const points = face.map(([x,y])=>[
      280+(x-(xmin+xmax)/2)*scale,
      100+(y-(ymin+ymax)/2)*scale
    ]);
    polygon.setAttribute("points",points.map(point=>point.map(v=>v.toFixed(2)).join(",")).join(" "));
    preview.append(polygon);
  }
  return preview;
}

function workflow(stage, slices = "") {
  const nodes = ["step-check","step-slice","step-plan"].map($);
  const names = ["模型预检","样盘切片","交付比较"];
  nodes.forEach((node,i)=>{
    node.dataset.state = i<stage ? "done" : i===stage ? "current" : "";
    node.textContent = i===1 && slices ? slices : names[i];
  });
}

function syncRun() {
  $("run").disabled=busy||!slicerReady||!checkedModel;
  $("quick-run").disabled=$("run").disabled;
  $("disrupt").disabled=$("delay-demo").disabled=$("run").disabled;
  $("unit").disabled=busy||!$("file").files.length;
}

function fittingDevices(mesh){
  return mesh.devices.filter(d=>d.fits).map(d=>d.name+(d.angle%90?"（斜放 "+d.angle+"°）":""));
}

async function inspectUpload() {
  const version = ++checkVersion;
  const file = $("file").files[0];
  $("model-name").textContent=file?.name || "内置展示支架";
  const unit = file ? $("unit").value : "mm";
  const outlet = $("mesh-check");
  checkedModel = null;
  syncRun();
  workflow(0);
  outlet.replaceChildren(make("p","正在检查 STL…","micro"));
  try {
    const stl = file ? await toBase64(file) : null;
    if(version!==checkVersion) return false;
    const mesh = await post("/api/inspect",{stl,unit});
    if(version!==checkVersion) return false;
    const fits = fittingDevices(mesh);
    outlet.replaceChildren(modelPreview(mesh),
      make("p",`${mesh.size.map(v=>Number(v.toFixed(3))).join(" × ")} mm · ${mesh.faces.toLocaleString("zh-CN")} 面`,"mesh-size"),
      make("p",fits.length ? `可摆放：${fits.join("、")}` : "超出当前设备的构建空间，请先确认单位或重新选择设备。",fits.length?"micro":"error"));
    if(mesh.faces!==mesh.preview.length) outlet.append(make("small",`预览抽样 ${mesh.preview.length} 面，切片使用完整网格。`));
    if(mesh.opening) outlet.append(make("p",openingLabel(mesh.opening),"micro"));
    if(file && mesh.unit_alternatives.length){
      outlet.append(make("p","按毫米解释时，模型最大尺寸不足 5 mm。请核对 CAD 导出单位，也可保留毫米。","micro"));
      const units=make("div","","button-row");
      for(const choice of mesh.unit_alternatives){
        const title=choice.unit==="in"?"英寸":"厘米";
        const size=choice.size.map(v=>Number(v.toFixed(2))).join(" × ");
        const button=make("button",`按${title}检查 · ${size} mm`,"secondary");
        button.type="button";
        button.addEventListener("click",()=>{
          $("unit").value=choice.unit;
          inspectUpload();
        });
        units.append(button);
      }
      outlet.append(units);
    }
    if(fits.length) {
      checkedModel={stl,unit};
      workflow(1);
    }
    return Boolean(checkedModel);
  } catch(error) {
    if(version!==checkVersion) return false;
    const retry = make("button","重试预检","quiet");
    retry.type="button";
    retry.addEventListener("click",inspectUpload);
    outlet.replaceChildren(make("p",error.message,"error"),retry);
    return false;
  } finally {
    if(version===checkVersion) syncRun();
  }
}

function queueMargins(route) {
  const entries = Object.entries(route.delay_margins);
  if(!entries.length) return null;
  const section = make("section","","queue-margins");
  section.append(make("h3","单台设备还能多等多久"),
    make("p","固定当前排盘，一次只改变一台的排队上界。超过余量后重新搜索路线。","micro"));
  for(const [device,margin] of entries) {
    const id = device==="small" ? "delay-a" : "delay-b";
    const row = make("div","","margin-row");
    const button = make("button",`试算 +${margin+1} 分钟`,"secondary");
    button.type="button";
    button.disabled=$(id).valueAsNumber+margin+1>1440;
    button.addEventListener("click",()=>{
      if(busy) return;
      if(inputsChanged()){
        status("制作条件已修改，请先重新计算。",true);
        return;
      }
      $(id).value=String($(id).valueAsNumber+margin+1);
      $("job").requestSubmit();
    });
    row.append(make("span",route.tracks.find(track=>track.id===device).name),make("strong",`${margin} 分钟`),button);
    section.append(row);
  }
  return section;
}

function addStat(list, name, val) {
  list.append(make("dt", name),make("dd", val));
}

function renderPlate(route, size) {
  const canvas = make("canvas", "", "plate");
  canvas.width = 495;
  canvas.height = 136;
  canvas.setAttribute("role","img");
  canvas.setAttribute("aria-label",`样盘俯视图，每盘 ${route.per_plate} 个外接矩形，方向 ${route.angle} 度`);
  const [bw,bd] = route.bed;
  const rad=route.angle*Math.PI/180;
  const c=route.angle===90?0:Math.cos(rad), s=Math.sin(rad);
  const w=size[0]*c+size[1]*s, d=size[0]*s+size[1]*c;
  const nx = Math.floor((bw - 12 + 8) / (w+8));
  const ctx = canvas.getContext("2d");
  const scale = Math.min(400/bw,110/bd);
  const x = (canvas.width - bw*scale)/2;
  const y = (canvas.height - bd*scale)/2;
  ctx.fillStyle = "#e7efe9";
  ctx.fillRect(x,y,bw*scale,bd*scale);
  ctx.strokeStyle = "#83a496";
  ctx.strokeRect(x,y,bw*scale,bd*scale);
  ctx.fillStyle = "#8bb9a3";
  for(let i=0;i<route.per_plate;i++){
    const px = x + (6+i%nx*(w+8))*scale;
    const py = y + (6+Math.floor(i/nx)*(d+8))*scale;
    ctx.save();
    ctx.translate(px+size[1]*s*scale,py);
    ctx.rotate(rad);
    ctx.fillRect(0,0,size[0]*scale,size[1]*scale);
    ctx.strokeRect(0,0,size[0]*scale,size[1]*scale);
    ctx.restore();
  }
  return canvas;
}

function metrics(route, plan) {
  const row = make("div","","metrics");
  const entries = [];
  if(plan.input.milestone) entries.push(["预计首批打完",route.first_upper,"分钟"]);
  entries.push(["预计最晚打完",route.upper_minutes,"分钟"],["总费用估算",decimal(route.cost),"元"]);
  for(const [label,value,unit] of entries){
    const cell = make("div","","metric");
    const number = make("b",String(value));
    number.append(make("small",unit));
    cell.append(make("span",label),number);
    row.append(cell);
  }
  return row;
}

function timeline(route, plan) {
  const section = make("section","","timeline");
  section.append(make("h3","加工时间线"),make("p","按设定的排队上界绘制，每盘完成后计入已交付件数。","micro"));
  const scale = Math.max(plan.input.minutes,route.upper_minutes);
  const percent = minutes => `${100*minutes/scale}%`;
  for(const track of route.tracks){
    const heading = make("div","","track-title");
    heading.append(make("b",track.name),make("span",`${track.quantity} 件 · ${track.plates} 盘 · ${track.angle}°`));
    const lane = make("div","","lane");
    const queue = make("span","","queue");
    queue.style.width=percent(track.queue[1]);
    queue.title=`排队上界 ${track.queue[1]} 分钟`;
    lane.append(queue);
    const evidence = [];
    track.batches.forEach((batch,index)=>{
      const block = make("span",String(batch.pieces),"batch");
      block.style.left=percent(batch.latest_start);
      block.style.width=percent(batch.latest_end-batch.latest_start);
      block.title=`第 ${index+1} 盘 · ${batch.pieces} 件 · 第 ${batch.latest_end} 分钟交付`;
      evidence.push(`${batch.pieces} 件 / ${batch.latest_end} 分`);
      lane.append(block);
    });
    const deadlines = [plan.input.minutes];
    if(plan.input.milestone) deadlines.unshift(plan.input.milestone.minutes);
    deadlines.forEach((time,index)=>{
      const marker = make("span","","marker");
      marker.style.left=percent(time);
      marker.title=`${deadlines.length===2&&index===0?"首批":"全量"}期限 ${time} 分钟`;
      lane.append(marker);
    });
    section.append(heading,lane,make("p",evidence.join("　·　"),"micro"));
  }
  const axis = make("div","","axis");
  axis.append(make("span","0 分"),make("span",`${scale} 分`));
  const key = make("div","","timeline-key");
  key.append(make("span","排队上界","key-queue"),make("span","设备加工 · 数字为件数","key-batch"),
             make("span","任务限时","key-marker"));
  section.append(axis,key);
  return section;
}

function routeDetails(route,plan){
  const container = make("div","","route-detail");
  container.append(timeline(route,plan));
  const detail = make("details","","audit");
  detail.append(make("summary","查看设备排盘与切片明细"));
  const tracks = make("div","","routes");
  for(const track of route.tracks){
    const card = make("article","","route");
    card.append(make("h3",track.name),renderPlate(track,plan.mesh.size),
                make("p",`最大样盘 · ${track.per_plate} 件，图示为外接矩形`,"micro"));
    const stats = make("dl");
    addStat(stats,"机器工时",`${(track.machine_seconds/60).toFixed(1)} 分`);
    addStat(stats,"准备与换盘",`${track.setup_minutes} 分`);
    addStat(stats,"排队区间",`${track.queue.join("–")} 分`);
    addStat(stats,"材料 / 费用",`${track.grams} g / ¥${decimal(track.cost)}`);
    card.append(stats);
    for(const m of track.measurements) card.append(make("p",`${m.pieces} 件样盘 × ${m.repeats} 盘 · ${m.seconds} 秒`));
    tracks.append(card);
  }
  detail.append(tracks);
  container.append(detail);
  return container;
}

function routesTable(plan, previous){
  const section = make("section","","route-selector");
  section.append(make("h3","比较路线"));
  const table = make("div","","comparison-list");
  const head = make("div","","comparison-header comparison-row");
  head.append(make("span","加工路线"),make("span","最晚打完"),make("span","费用"));
  table.append(head);
  const ordered = [...plan.routes].sort((a,b) =>
    (b.id===plan.recommended)-(a.id===plan.recommended) ||
    (b.id===plan.evaluation.fastest_single)-(a.id===plan.evaluation.fastest_single) ||
    a.upper_minutes-b.upper_minutes || a.cost-b.cost);
  const base = plan.recommended?.split("-early-")[0];
  const highlighted = new Set(ordered.slice(0,2).map(r=>r.id));
  if(base) highlighted.add(base);
  highlighted.add(selected);
  const more = make("details","","extra-routes");
  const extra = make("div","","comparison-list");
  for(const route of ordered){
    const button = make("button","","comparison-row comparison-option");
    button.type="button";
    button.dataset.route=route.id;
    button.setAttribute("aria-pressed",String(route.id===selected));
    const first = make("span","","comparison-name");
    const layout = route.tracks.map(t=>t.batches.map(b=>b.pieces).join("→")).join(" / ");
    first.append(make("strong",route.name),
                 make("small",`${labels[route.outcome]}${plan.input.milestone ? ` · 首批 ${route.first_upper} 分` : ""} · 排盘 ${layout}`));
    button.append(first,make("span",`${route.upper_minutes} 分`),make("span",`¥${decimal(route.cost)}`));
    button.addEventListener("click",()=>{
      selected=route.id;
      syncSchool();
      render(plan,previous);
      const replacement=[...document.querySelectorAll(".comparison-option")].find(el=>el.dataset.route===route.id);
      replacement?.focus({preventScroll:true});
    });
    (highlighted.has(route.id)?table:extra).append(button);
  }
  section.append(table);
  if(extra.children.length){
    more.append(make("summary",`展开其余 ${extra.children.length} 条路线`),extra);
    section.append(more);
  }
  return section;
}

function fitNote(route,minutes){
  const first=route.tracks[0].batches[0], diff=route.fit_comparison;
  const text="首盘只打 1 件，预计第 "+first.earliest_end+"–"+first.latest_end+" 分钟完成。预留 "+minutes+" 分钟试装，人工确认通过后再开余盘。";
  if(!diff) return text;
  return text+" 同机直接排满首盘会打 "+diff.bulk_first+" 件。试装前少打 "+diff.held_back+" 件，最晚打完"+
    (diff.extra_minutes>=0?"增加 ":"缩短 ")+Math.abs(diff.extra_minutes)+" 分钟，费用"+
    (diff.extra_cost===0?"不变。":(diff.extra_cost>0?"增加":"减少")+" ¥"+decimal(Math.abs(diff.extra_cost))+"。");
}

function render(plan, previous) {
  const outlet = $("result");
  const rec = plan.routes.find(x=>x.id===plan.recommended);
  const active = plan.routes.find(x=>x.id===selected);
  const noRoute = !plan.completed&&!plan.routes.length;
  const result = make("section","","recommend"+(rec||plan.completed?"":" warn"));
  result.append(make("b",plan.completed ? "全部件数已验收" : noRoute?"没有可用的排盘方案":rec?`建议选择 ${rec.name}`:"目前的时间或预算不够"));
  result.append(make("p",plan.completed
    ? `已记录 ${plan.input.quantity} 件和实际花费 ¥${decimal(plan.input.progress.spent)}，无需安排新样盘。`
    : rec
    ? `按样机最长等待时间估算，距截止还剩 ${plan.input.minutes-rec.upper_minutes} 分钟，预算还剩 ¥${decimal(plan.input.budget-rec.cost)}。另请核对工坊取件时段。`
    : noRoute?"请查看下方的设备检查结果，核对单位、摆放方向和设备状态。":"查看需要延长的期限或增加的预算，确认后可以复算。"));
  if(active && plan.input.fit_minutes) result.append(make("p",fitNote(active,plan.input.fit_minutes)));
  if(rec && plan.input.milestone){
    const base = plan.candidates.find(r=>r.id===rec.id.split("-early-")[0]);
    if(base && base.id!==rec.id && base.first_upper>rec.first_upper){
      const diff = Number((rec.cost-base.cost).toFixed(2));
      const price = diff===0 ? "费用相同" : `费用${diff>0?"增加":"减少"} ¥${decimal(Math.abs(diff))}`;
      result.append(make("p",`同一设备分工下，先开小盘让首批提前 ${base.first_upper-rec.first_upper} 分钟，${price}。`));
    }
  }
  if(plan.evaluation.incomplete) result.append(make("p","部分盘型切片失败或达到时间上限，计算基于已测盘型。","error"));
  const meta = make("p",`${plan.mesh.size.map(v=>Number(v.toFixed(3))).join(" × ")} mm · ${plan.mesh.faces} 面 · ${plan.input.quantity} 件 · ${plan.profile}`,"result-meta");
  const failed = plan.unavailable.map(row=>make("p",`${row.name || row.resource}：${row.reason}`,"result-meta"));
  const extras = [];
  const progress = plan.input.progress;
  const progressNotes = [];
  if(plan.revision) {
    progressNotes.push(make("p",plan.agent.model==="手动确认"?"手动换版":
      plan.agent.model+" 选择了换版重排 · "+plan.revision.previous_sha256.slice(0,8)+" → "+plan.mesh.sha256.slice(0,8),"result-meta"));
    progressNotes.push(make("p",plan.revision.summary,"progress-reading"));
    progressNotes.push(make("p",plan.revision.comparison,"change"));
  }
  if(progress) {
    const first = plan.input.requested_milestone;
    let text = `已验收 ${progress.accepted} / ${plan.input.quantity} 件 · 本次重排 ${progress.remaining} 件 · 已花 ¥${decimal(progress.spent)}`;
    if(first) text += plan.input.milestone
      ? ` · 首批还差 ${plan.input.milestone.pieces} 件`
      : " · 首批件数已齐";
    progressNotes.push(make("p",text,"progress-reading"));
  }
  if(previous && previous.mesh.sha256===plan.mesh.sha256 && previous.mesh.unit===plan.mesh.unit) {
    const beforeName = previous.routes.find(x=>x.id===previous.recommended)?.name || "无稳妥方案";
    const afterName = rec?.name || "无稳妥方案";
    const old = previous.input, now = plan.input;
    const changes = ["件数","预算","全量期限","排队增量","停用设备","首批要求","并行权限","验收进度","自动支撑"].filter((_,i)=>{
      const key = ["quantity","budget","minutes","delays","unavailable","requested_milestone","parallel","progress","support"][i];
      return JSON.stringify(old[key])!==JSON.stringify(now[key]);
    });
    if(changes.length) extras.push(make("p",`${changes.join("、")}有变化：${beforeName} → ${afterName}`,"change"));
  }
  if(plan.tradeoffs.length) {
    const section = make("div","","trade");
    section.append(make("h3","调整多少可以恢复可行"));
    for(const option of plan.tradeoffs) {
      const route = plan.routes.find(r=>r.id===option.id);
      const changes = [];
      if(option.extra_minutes) changes.push(`全量延长 ${option.extra_minutes} 分钟`);
      if(option.extra_first_minutes) changes.push(`首批延长 ${option.extra_first_minutes} 分钟`);
      if(option.extra_budget) changes.push(`预算追加 ¥${decimal(option.extra_budget)}`);
      const text = `${route.name} · ${changes.join("，")}`;
      const line = make("div","","button-row");
      const suggested = option.id===plan.agent?.suggested_id;
      if(suggested) line.classList.add("agent-option");
      const use = make("button","应用后复算","secondary");
      use.addEventListener("click",()=>{
        if(busy) return;
        if(inputsChanged()){
          status("制作条件已修改，请先重新计算，再应用调整。",true);
          return;
        }
        $("budget").value = Math.max(plan.input.budget,route.cost).toFixed(2);
        $("minutes").value = Math.max(plan.input.minutes,route.upper_minutes);
        if(plan.input.milestone) $("first-minutes").value=Math.max(plan.input.milestone.minutes,route.first_upper);
        $("job").requestSubmit();
      });
      use.disabled = route.upper_minutes>10080 || route.cost>10000;
      line.append(make("span",suggested ? `模型建议 · ${text}` : text),use);
      section.append(line);
    }
    extras.push(section);
  }
  const trace = make("details","","audit");
  trace.append(make("summary","查看工具运行记录"));
  if(plan.agent) trace.append(make("p",plan.agent.model+" · "+plan.agent.tool,"micro"));
  if(plan.agent?.tool==="update_progress")
    trace.append(make("p",`模型 ${plan.agent.model} 整理进度，用户确认后运行重排。`,"micro"));
  trace.append(make("p",`本次实际切片 ${plan.evaluation.fresh_slices} 次，复用 ${plan.evaluation.reused_slices} 个已测盘型。`,"micro"));
  const list = make("ol");
  for(const event of plan.trace) list.append(make("li",event.detail));
  trace.append(list,make("p",`设备条件来源：${plan.source}。导出的 JSON 含模型、排盘、配置和 G-code 的 SHA-256，以及每盘测量结果。`,"micro"));
  const selection = [];
  if(active){
    for(const warning of active.warnings) selection.push(make("p",warning,"error"));
    selection.push(metrics(active,plan));
    if(active.id!==plan.recommended) selection.push(make("p",`正在查看 ${active.name} · ${labels[active.outcome]}`,"change"));
    for(const reason of active.reasons) selection.push(make("p",reason,"route-reason"));
    const margins = queueMargins(active);
    if(margins) selection.push(margins);
    selection.push(routeDetails(active,plan),routesTable(plan,previous));
  }
  outlet.replaceChildren(result,meta,...progressNotes,...selection,...failed,...extras,trace);
}

function formInputs(){
  return {
    quantity:$("quantity").valueAsNumber,budget:$("budget").valueAsNumber,minutes:$("minutes").valueAsNumber,
    fit_minutes:$("fit").checked?$("hold").valueAsNumber:0,support:$("support").checked,
    parallel:!$("fit").checked && $("parallel").checked,unit:$("file").files.length ? $("unit").value : "mm",
    progress:$("recovery").checked ? {
      accepted:$("accepted").valueAsNumber,spent:$("spent").valueAsNumber,
      ready_in:{small:$("ready-a").valueAsNumber,large:$("ready-b").valueAsNumber}
    } : null,
    milestone:$("milestone").checked ? {pieces:$("first-pieces").valueAsNumber,minutes:$("first-minutes").valueAsNumber} : null,
    delays:{small:$("delay-a").valueAsNumber,large:$("delay-b").valueAsNumber},
    unavailable:[...($("offline-a").checked?["small"]:[]),...($("offline-b").checked?["large"]:[])]
  };
}
let lastInputs = null;
let lastFile = null;
function inputsChanged(){
  return JSON.stringify(formInputs())!==lastInputs || ($("file").files[0] || null)!==lastFile;
}

function refreshQuote(){
  const card=$("quote-brief"), stale=current&&inputsChanged();
  card.hidden=Boolean(current&&!stale);
  $("single").classList.toggle("stale-quote",Boolean(stale));
  if(card.hidden){$("quick-run").textContent="计算工时和费用";return;}
  card.querySelector("strong").textContent=stale?"条件已变，请重新计算":"本次试算";
  $("quick-run").textContent=stale?"按新条件重新计算":"计算工时和费用";
  const fields=[["quantity","打印数量","件"],["minutes","距截止",""],["budget","预算","元"]];
  card.querySelector(".quote-numbers").replaceChildren(...fields.map(([id,label,unit])=>{
    const input=$(id),node=make("div"),n=input.valueAsNumber;
    node.append(make("small",label),make("strong",!Number.isFinite(n)||!input.validity.valid?"请核对":
      id==="minutes"?(n<60?n+" 分钟":Math.floor(n/60)+" 小时"+(n%60?" "+n%60+" 分":"")):n+" "+unit));
    return node;
  }));
  $("quote-note").textContent=[
    $("fit").checked?"先试装 1 件":$("parallel").checked?"允许双机并行":"单机打印",
    $("support").checked?"自动支撑":"不加支撑",
    $("milestone").checked?"先取 "+$("first-pieces").value+" 件":"无需分批"
  ].join("　·　");
}
function syncMilestone(){
  const total=$("quantity").valueAsNumber;
  const remaining=total-($("recovery").checked?$("accepted").valueAsNumber:0);
  if(total===1) $("milestone").checked=false;
  if(remaining<2) $("fit").checked=false;
  $("milestone").disabled=busy||total===1;
  $("fit").disabled=busy||remaining<2;
  $("hold-label").hidden=!$("fit").checked;
  $("hold").disabled=busy||!$("fit").checked;
  $("parallel").disabled=busy||$("fit").checked;
  $("first-pieces").max=String(Math.max(1,(total||16)-1));
  if(total>=2 && $("first-pieces").valueAsNumber>=total) $("first-pieces").value=total-1;
  $("first-fields").hidden=!$("milestone").checked;
  $("first-pieces").disabled=busy||!$("milestone").checked;
  const firstComplete=$("recovery").checked && $("accepted").valueAsNumber >= $("first-pieces").valueAsNumber;
  $("first-minutes").disabled=busy||!$("milestone").checked||firstComplete;
  $("recovery-fields").hidden=!$("recovery").checked;
  for(const id of ["accepted","spent","ready-a","ready-b"]) $(id).disabled=busy||!$("recovery").checked;
  $("accepted").max=String($("quantity").valueAsNumber||16);
  refreshQuote();
}

function status(text,error=false) {
  refreshQuote();
  $("notice").textContent = text;
  $("notice").className = error ? "error" : "result-meta";
}

function setBusy(value) {
  busy=value;
  $("upload-all").disabled=$("try-fit").disabled=$("use-own").disabled=$("trial-next").disabled=$("trial-pass").disabled=value;
  for(const control of document.querySelectorAll("#job input,#job button,#job textarea,#job select,.brief-pane :is(button,input,select,textarea)")) control.disabled=value;
  syncMilestone();
  syncRun();
  $("export").disabled=$("handoff").disabled=value || !current || inputsChanged();
}

$("job").addEventListener("input",()=>{
  syncMilestone();
  $("export").disabled=$("handoff").disabled=busy || !current || inputsChanged();
  if (current && !busy && !$("notice").classList.contains("error")) status("");
  if (schoolPlan && schoolTaskKey!==JSON.stringify(schoolFields())) {
    schoolPlan=null;
    $("campus-export").disabled=true;
    $("campus-options").replaceChildren();
    $("campus-freshness").textContent="期限或任务已改变，请重新读取学校数据并规划。";
  }
});
$("file").addEventListener("change",()=>{
  singleChat.clear();
  $("brief").value="";
  clearTrial();
  current=lastInputs=lastFile=selected=null;
  history=[];
  $("export").disabled=$("handoff").disabled=true;
  $("manual-fit").hidden=true;
  $("result").replaceChildren(make("div","核对件数、时间和预算后，就能计算工时。","empty"));
  status("");workflow(0);
  const f = $("file").files[0];
  $("file-name").textContent = f ? `自选模型 · ${f.name}` : "当前使用内置展示支架";
  inspectUpload();
  syncSchool();
});
$("unit").addEventListener("change",inspectUpload);

function acceptPlan(plan, fields, file){
  $("tab-width").disabled=false;
  $("revision").hidden=true;
  revisionContext=null;
  if (current && !plan.revision && (current.mesh.sha256 !== plan.mesh.sha256 || current.mesh.unit !== plan.mesh.unit)) history=[];
  selected=plan.recommended || plan.agent?.suggested_id || plan.tradeoffs[0]?.id || plan.routes[0]?.id || null;
  render(plan,current);
  current=plan;
  $("manual-fit").hidden=plan.input.quantity<2 || Boolean(plan.input.progress?.accepted);
  lastInputs=JSON.stringify(fields);
  lastFile=file || null;
  history.push({input:plan.input,mesh:plan.mesh,revision:plan.revision,recommended:plan.recommended,generated_at:plan.generated_at,agent:plan.agent});
  workflow(3,`切片 ${plan.evaluation.fresh_slices} 次 · 复用 ${plan.evaluation.reused_slices}`);
  status("");
  schoolTaskKey="";syncSchool();
  const gated=plan.input.fit_minutes && !plan.input.progress?.accepted && plan.recommended;
  $("trial").hidden=!gated;
  if(gated){
    $("trial-title").textContent="先试 1 件，再打 "+(plan.input.quantity-1)+" 件";
    const strip=$("plate-strip");
    strip.replaceChildren(make("span","1","tested"),make("b","试装 →"));
    for(let n=2;n<=plan.input.quantity;n++) strip.append(make("span",String(n)));
    $("gauge").hidden=!plan.mesh.opening;
    updateGauge();
    $("trial-note").textContent=openingLabel(plan.mesh.opening)+" "+fitNote(plan.routes.find(r=>r.id===plan.recommended),plan.input.fit_minutes);
    $("trial-next").hidden=$("trial-pass").hidden=false;
    $("trial").scrollIntoView({block:"start"});
  } else $("comparison").scrollIntoView({block:"start"});
}

$("job").addEventListener("submit",async event=>{
  event.preventDefault();
  if (busy || !checkedModel || !slicerReady) return;
  const update = confirmedUpdate;
  confirmedUpdate = null;
  setBusy(true);
  status("正在检查网格、排盘并运行 PrusaSlicer…");
  try {
    const f = $("file").files[0];
    const fields = formInputs();
    const body = {...fields,stl:checkedModel.stl};
    workflow(1);
    const plan = await post("/api/plan",body);
    if(update) plan.agent=update;
    acceptPlan(plan,fields,f);
  } catch(error) {
    status(error.message + (current && !inputsChanged() ? " 下方仍显示上一次成功结果。" : ""),true);
  } finally {
    setBusy(false);
  }
});
$("disrupt").addEventListener("click",()=>{
  $("offline-b").checked=true;
  $("job").requestSubmit();
});
$("recovery-demo").addEventListener("click",async()=>{
  singleChat.clear();
  if(busy) return;
  clearTrial();
  HTMLFormElement.prototype.reset.call($("job"));
  $("file-name").textContent="当前使用内置展示支架";
  $("recovery").checked=true;
  $("accepted").value="2";
  $("spent").value="14";
  $("minutes").value="320";
  $("offline-b").checked=true;
  syncMilestone();
  if(await inspectUpload()) $("job").requestSubmit();
});
$("delay-demo").addEventListener("click",()=>{
  $("delay-b").value=String(Math.min(1440,$("delay-b").valueAsNumber+15));
  $("job").requestSubmit();
});
$("reset").addEventListener("click",async ()=>{
  singleChat.clear();
  clearTrial();
  HTMLFormElement.prototype.reset.call($("job"));
  $("campus-site").value="";
  syncMilestone();
  $("assist-status").hidden=true;
  $("file-name").textContent="当前使用内置展示支架";
  if(await inspectUpload()) $("job").requestSubmit();
});
function download(body,type,name){
  const url = URL.createObjectURL(new Blob([body],{type}));
  const anchor = make("a");anchor.href=url;anchor.download=name;anchor.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

$("export").addEventListener("click",()=>{
  if(!current) return;
  download(JSON.stringify({...current,selected,history,campus_site:$("campus-site").value || null,school_plan:schoolPlan},null,2),"application/json","qizao-plan.json");
});
$("handoff").addEventListener("click",()=>{
  if(!current) return;
  const {input, mesh} = current;
  const route = current.routes.find(r=>r.id===selected);
  const rows = [
    "起造加工核对单",current.generated_at,`设备条件来源  ${current.source}`,
    `切片工艺  ${current.profile}`,
    `学校 3D 打印意向取件地点  ${$("campus-site").value || "待与工坊确认"}`,
    `模型  ${mesh.size.map(v=>Number(v.toFixed(3))).join(" × ")} mm，导出单位 ${mesh.unit}`,
    `任务  ${input.quantity} 件，预算 ¥${decimal(input.budget)}，全量期限 ${input.minutes} 分钟`,
    ...(input.milestone?[`首批要求  ${input.milestone.pieces} 件，${input.milestone.minutes} 分钟`]:[]),
    "",route?`所选路线  ${route.name}（${labels[route.outcome]}）`:current.completed?"全部件数已验收":"当前未选出可核对路线"
  ];
  if(route){
    rows.push(...route.warnings);
    if(input.fit_minutes) rows.push(fitNote(route,input.fit_minutes));
    rows.push(`预计全量  ${route.lower_minutes}–${route.upper_minutes} 分钟  估算费用 ¥${decimal(route.cost)}`);
    if(input.milestone) rows.push(`预计首批  ${route.first_lower}–${route.first_upper} 分钟`);
    rows.push(...route.reasons);
    for(const track of route.tracks){
      rows.push("",`${track.name}  ${track.quantity} 件 / ${track.plates} 盘 / 旋转 ${track.angle}°`,
                `排队假设 ${track.queue.join("–")} 分钟`);
      if(track.id in route.delay_margins) rows.push(`仅本设备变化时，额外排队余量 ${route.delay_margins[track.id]} 分钟`);
      track.batches.forEach((batch,i)=>rows.push(`第 ${i+1} 盘  ${batch.pieces} 件  排队上界下第 ${batch.latest_end} 分钟完成`));
    }
  }
  if(current.revision) rows.push(current.revision.summary,current.revision.comparison);
  else if(input.fit_minutes && mesh.opening) rows.push(openingLabel(mesh.opening),clearance(mesh.opening));
  if(input.progress){
    rows.push("",`已验收 ${input.progress.accepted} 件，剩 ${input.progress.remaining} 件，已花费 ¥${decimal(input.progress.spent)}`);
    if(input.requested_milestone && !input.milestone) rows.push("首批件数已齐。");
  }
  if(schoolPlan){
    rows.push("",`学校数据读取时间  ${schoolPlan.snapshot_at}`,`材料和颜色  ${schoolPlan.material} / ${schoolPlan.color}`,
              `优先联系  ${schoolPlan.priority_to_check.join("、")||"待确认"}`);
    for(const site of schoolPlan.sites) rows.push(`${site.name}  排队 ${site.queue_count??"未返回"} / 正在加工 ${site.processing_count??"未返回"}`);
  }
  rows.push("","学校以系统核算的积分为准。打印服务 https://make.sjtu.edu.cn/thdprint/upload",
            "提交前请加工方核对设备与材料设置、可用时段、并行安排和模型适用性。","加工方确认 ____________________",
            `模型 SHA-256  ${mesh.sha256}`);
  download("\uFEFF"+rows.join("\r\n")+"\r\n","text/plain;charset=utf-8","起造加工核对单.txt");
});
$("extract").addEventListener("click",async()=>{
  if(busy) return;
  const brief = $("brief").value.trim();
  const feedback = $("assist-status");
  feedback.hidden=false;
  feedback.className="micro";
  if(!brief) {
    feedback.textContent="请先输入制作需求。";
    return;
  }
  setBusy(true);
  feedback.textContent="正在调用模型 API…";
  try {
    const {fields,model} = await post("/api/brief",{brief});
    const missing = [];
    const hasFirst = fields.first_pieces!==null || fields.first_minutes!==null;
    const mapping = [["quantity","quantity","数量"],["budget","budget","预算"],["minutes","minutes","全量限时"]];
    if(hasFirst) mapping.push(["first_pieces","first-pieces","首批数量"],["first_minutes","first-minutes","首批限时"]);
    for(const [key,id,label] of mapping){
      $(id).value=fields[key] ?? "";
      if(fields[key]===null) missing.push(label);
    }
    if(!hasFirst) for (const id of ["first-pieces","first-minutes"]) $(id).value="";
    $("milestone").checked=hasFirst;
    feedback.textContent=`模型 API 已返回（${model}）。` +
      (missing.length ? `请补充${missing.join("、")}。` : "已填写需求草稿。") +
      (hasFirst ? "核对后运行切片。" : "如需首批，请勾选并填写。");
    if(current) status("已填写新需求，下方仍显示上一次切片结果。");
    syncSchool();
  } catch(error) {
    feedback.textContent=error.message;
    feedback.className="micro error";
  } finally {
    setBusy(false);
  }
});

function showProgressDraft(feedback, prefix, model, updates, context){
  const names = {
    accepted:["accepted","已验收","件"],spent:["spent","已花费","元"],
    minutes:["minutes","距全量截止","分"],first_minutes:["first-minutes","距首批截止","分"],
    small_ready:["ready-a","A 至少再等","分"],large_ready:["ready-b","B 至少再等","分"],
    small_offline:["offline-a","A 停用",""],large_offline:["offline-b","B 停用",""]
  };
  const draft = Object.entries(updates).filter(([key])=>key in names);
  if(!draft.length){
    feedback.textContent=prefix+"请补充累计验收件数、费用、设备状态或剩余时间。";
    return;
  }
  const summary = draft.map(([key,value])=>{
    const [_,label,unit] = names[key];
    return `${label} ${typeof value==="boolean"?(value?"是":"否"):value+unit}`;
  }).join(" · ");
  const apply = make("button","确认更新并重排","secondary");
  apply.type="button";
  apply.addEventListener("click",()=>{
    if(busy) return;
    if(JSON.stringify(formInputs())!==context.fields || ($("file").files[0]||null)!==context.file){
      feedback.textContent="表单或文件已变化，请重新让智能体整理进度。";
      return;
    }
    $("recovery").checked=true;
    for(const [key,value] of draft){
      const input = $(names[key][0]);
      if(typeof value==="boolean") input.checked=value;
      else input.value=value;
    }
    syncMilestone();
    feedback.textContent=prefix+"已确认并填入进度。";
    if(!checkedModel || !slicerReady || !$("job").reportValidity()) return;
    confirmedUpdate={model,tool:"update_progress",confirmed_fields:updates};
    $("job").requestSubmit();
  });
  feedback.replaceChildren(make("span",prefix+`待确认：${summary}。其他条件沿用表单。 `),apply);
}

$("ask-agent").addEventListener("click",async()=>{
  if(busy) return;
  const question = $("brief").value.trim();
  const feedback = $("assist-status");
  feedback.hidden=false;
  feedback.className="micro";
  if(!question){
    feedback.textContent="请先输入问题。";
    return;
  }
  setBusy(true);
  feedback.textContent="模型正在选择检查工具…";
  try {
    const fields = formInputs();
    const file = $("file").files[0];
    const stl = file ? (checkedModel?.stl ?? await toBase64(file)) : null;
    const school = schoolPlan && schoolTaskKey===JSON.stringify(schoolFields()) ? schoolRequest() : null;
    singleChat.add("user",question);
    const result = await post("/api/agent",{...fields,question,stl,school,dialog:singleContext()});
    $("brief").value="";
    const prefix = `模型 API 已返回（${result.model}）。`;
    if(result.plan) {
      const plan = result.plan;
      plan.agent={model:result.model,tool:result.tool,suggested_id:result.suggested_id};
      acceptPlan(plan,fields,file);
      feedback.textContent=prefix+"已调用交付规划。"+(result.suggested_id
        ? "请在结果区确认调整后复算。"
        : result.selection_unavailable ? "模型未能比较调整项，仍可查看规划结果。"
        : plan.tradeoffs.length ? "可以补充首批、全量或预算中哪一项允许调整。" : "");
    } else if(result.tool==="revise_fit") {
      openRevision(result,question,feedback);
    } else if(result.update) {
      showProgressDraft(feedback,prefix,result.model,result.update,{fields:JSON.stringify(fields),file:file||null});
    } else if(result.inspection) {
      const mesh = result.inspection;
      const fits = fittingDevices(mesh);
      feedback.textContent=prefix+`已调用模型预检。外形 ${mesh.size.map(v=>Number(v.toFixed(3))).join(" × ")} mm。有效放置设备 ${fits.join("、")||"无"}。`;
    } else if(result.tool==="campus_service") {
      await syncSchool();
      const proposal=result.school_suggestion;
      const matched=schoolPlan && result.school_snapshot_at===schoolPlan.snapshot_at &&
        schoolPlan.sites.some(site=>site.name===proposal?.site && JSON.stringify(site.option)===JSON.stringify(proposal.changes));
      const text=matched ? `可核对页面下方 ${proposal.site} 的调整方案，是否应用由你确认。`
        : schoolPlan ? "已按学校数据完成选点比较，请查看页面下方。"
        : result.school_error || "请在页面下方核对学校数据和任务条件。";
      feedback.replaceChildren(prefix+text+" ",
        Object.assign(make("a","查看选点结果 "),{href:"#campus-live-title"}),
        Object.assign(make("a","打开交大 3D 打印服务"),{href:"https://make.sjtu.edu.cn/thdprint/upload",target:"_blank",rel:"noopener"}));
    } else {
      feedback.textContent=result.answer || "请告诉我想了解哪一项排盘、时间或模型尺寸。";
    }
    const toolText=feedback.textContent.replace(prefix,"");
    const reply=result.plan ? (result.plan.recommended?
      "已重算。"+result.plan.routes.filter(r=>r.id===result.plan.recommended).map(r=>
        r.name+"，最晚打完 "+r.upper_minutes+" 分钟，合计 ¥"+decimal(r.cost)+"。").join(""):toolText)
      : result.tool==="inspect_model" || result.update || result.tool==="campus_service" ? toolText : result.answer || toolText;
    const actions={explain:"方案解读",revise_fit:"换版",plan_delivery:"排程",update_progress:"进度",inspect_model:"预检",campus_service:"取件",clarify:"核对"};
    singleChat.add("assistant",reply,result.model+" · "+(actions[result.tool]||"分析"));
    if(result.tool!=="revise_fit")$("single-log").scrollIntoView({block:"nearest"});
    if(!result.update && result.tool!=="campus_service" && result.tool!=="revise_fit")feedback.hidden=true;
  } catch(error) {
    feedback.textContent=error.message;
    singleChat.record("请求失败",error.message);
    feedback.className="micro error";
  } finally {
    setBusy(false);
  }
});

fetch("/api/status",{headers:usageHeaders()}).then(async r=>{
  const config = await r.json();
  if(!r.ok) throw new Error(config.error);
  return config;
}).then(({slicer_ready,model_ready,source,resource_names})=>{
  slicerReady = slicer_ready;
  $("connection").textContent=slicer_ready?(model_ready?"切片与对话已配置":"切片已配置"):"切片暂不可用";
  $("connection").classList.toggle("ready",slicer_ready);
  $("upload-all").disabled=false;
  $("model-status").textContent=model_ready
    ? "可以直接问工时，或用一句话填写打印要求。"
    : "模型 API 未配置，当前可手动填写条件并运行切片。";
  $("brief-controls").hidden=!model_ready;
  if(model_ready){
    const jump=$("chat-jump");
    const watch=new IntersectionObserver(()=>{
      const box=$($("team").hidden?"brief":"team-text").getBoundingClientRect();
      jump.hidden=box.height>0 && box.bottom>0 && box.top<innerHeight;
    });
    for(const id of ["brief","team-text"])watch.observe($(id));
    jump.hidden=false;
  }
  $("model-guide").hidden=model_ready;
  $("source").textContent=source;
  $("resource-a").textContent=resource_names.small+" 暂停接单";
  $("resource-b").textContent=resource_names.large+" 暂停接单";
  $("job").inert=false;
  $("try-fit").disabled=!slicer_ready;
  $("use-own").disabled=false;
  inspectUpload();
}).catch(error=>{
  $("connection").textContent="服务未就绪";
  $("model-status").textContent="无法读取模型配置。";
  status(error.message,true);
});

let schoolRefreshPending=false;
$("campus-refresh").addEventListener("click",syncSchool);
$("campus-export").addEventListener("click",()=>{
  if(schoolPlan) download(JSON.stringify({...schoolPlan,selected_site:$("campus-site").value||null},null,2),"application/json","起造-学校选点方案.json");
});
$("campus-material").addEventListener("change",()=>{
  if(campusSnapshot) refreshColors("");
  syncSchool();
});
$("campus-color").addEventListener("change",syncSchool);
$("campus-period").addEventListener("change",syncSchool);
$("campus-pickup").addEventListener("change",syncSchool);
window.addEventListener("DOMContentLoaded",()=>syncSchool());
setInterval(()=>{if(!document.hidden) syncSchool();},60_000);

let revisionContext = null;
function openRevision(result, question, feedback) {
  if (!current || inputsChanged() || current.mesh.sha256 !== result.previous_sha256) {
    feedback.textContent = "请先为原版 STL 运行一次交付规划，再反馈试装结果。";
    return;
  }
  const total = current.input.quantity;
  if (total < 2 || current.input.progress?.accepted > 0) {
    feedback.textContent = "此流程适用于首件试装失败、其余件尚未开工的任务。请核对当前任务进度。";
    return;
  }
  revisionContext = {previous:current, model:result.model, question};
  $("tab-width").disabled=true;
  $("trial").hidden=true;
  feedback.textContent = "收到试装反馈。请先与工坊确认余盘未开打，再上传修正后的文件。";
  $("revision-summary").textContent = (result.model==="手动确认"?"手动换版":result.model+" 已选择换版重排")+
    "。旧版尺寸 " + current.mesh.size.join(" × ") + " mm。失败的首件不计入合格件。";
  $("revision-count").replaceChildren(new Option("只打原单余下 " + (total-1) + " 件","remaining"),
    new Option("补回失败首件，共打 " + total + " 件","replace"));
  for (const id of ["revision-file","revision-first","revision-minutes","revision-spent"]) $(id).value="";
  $("revision-unit").value=current.mesh.unit;
  $("revision-confirm").checked=false;
  $("retest").checked=false;
  $("revision-first-label").hidden=!current.input.milestone;
  $("revision-status").textContent="";
  $("fit-preview").textContent="";
  $("try-new").hidden=!trialFile || trialFile!==lastFile;
  $("revision").hidden=false;
  $("revision").scrollIntoView({block:"start"});
}

$("revision-run").addEventListener("click",async()=>{
  if (busy || !revisionContext) return;
  const {previous,model,question}=revisionContext;
  const message=$("revision-status");
  try {
    if (current!==previous || inputsChanged()) throw Error("原任务条件已变，请重新规划后再反馈。");
    const file=$("revision-file").files[0];
    const spent=$("revision-spent").valueAsNumber, minutes=$("revision-minutes").valueAsNumber;
    if (!file || !$("revision-confirm").checked || !Number.isFinite(spent) || !Number.isInteger(minutes))
      throw Error("请上传新版 STL，填写实际花费和剩余时间，并确认余盘状态。");
    const fields=formInputs(), unit=$("revision-unit").value;
    const replace=$("revision-count").value==="replace";
    const target=fields.quantity-(replace?0:1);
    const due=$("revision-first").valueAsNumber;
    const milestone=previous.input.milestone && Number.isFinite(due)
      ? {pieces:previous.input.milestone.pieces,minutes:due} : null;
    if (milestone && milestone.pieces>=target) throw Error("新版首批已覆盖全部件数，请将全量时限设为首批时限，并清空首批时限。");
    setBusy(true);
    message.textContent="正在用修正后的几何重新切片、比较设备与预算…";
    const [stl,original]=await Promise.all([toBase64(file),lastFile?toBase64(lastFile):null]);
    const fit_minutes=$("retest").checked ? $("hold").valueAsNumber : 0;
    const plan=await post("/api/revision",{...fields,fit_minutes,parallel:!fit_minutes && $("parallel").checked,original_quantity:fields.quantity,
      previous_sha256:previous.mesh.sha256,previous_geometry:previous.mesh.geometry_sha256,
      ...(original?{previous_stl:original,previous_unit:previous.mesh.unit}:{}),
      replace_failed:replace,spent,minutes,milestone,stl,unit});
    const transfer=new DataTransfer();
    transfer.items.add(file);
    $("file").files=transfer.files;
    const assigned=$("file").files[0];
    if(sampleFiles.has(file))sampleFiles.add(assigned);
    $("file-name").textContent="修订模型 · "+file.name;
    $("unit").value=unit;
    $("quantity").value=target;
    $("fit").checked=Boolean(fit_minutes);
    $("minutes").value=minutes;
    $("recovery").checked=true;
    $("accepted").value=0;
    $("spent").value=spent;
    $("ready-a").value=plan.input.progress.ready_in.small ?? 0;
    $("ready-b").value=plan.input.progress.ready_in.large ?? 0;
    $("milestone").checked=Boolean(milestone);
    if (milestone) $("first-minutes").value=due;
    await inspectUpload();
    plan.agent={tool:"revise_fit",model,question};
    const summary="原版首件试装失败，已花 ¥"+spent+"。新版 "+plan.mesh.size.join(" × ")+" mm，已重新规划 "+target+" 件。";
    plan.revision.summary=summary;
    plan.revision.comparison=compareOpenings(previous.mesh,plan.mesh);
    clearTrial();
    acceptPlan(plan,formInputs(),assigned);
    $("assist-status").hidden=false;
    $("assist-status").textContent=summary;
    singleChat.add("assistant",summary+" "+plan.revision.comparison,"换版结果");
    $("comparison").scrollIntoView({block:"start"});
  } catch(error) {
    message.textContent=error.message;
  } finally {
    setBusy(false);
  }
});

function openingLabel(opening){
  return opening ? "中心 X 向净宽最小采样值 " + opening.min_mm + " mm。" : "未识别稳定的中心开口。";
}

function clearance(opening){
  const width=$("tab-width").valueAsNumber;
  if(!opening || !current?.input.fit_minutes || !(width>0 && width<=1000)) return "";
  const gap=Number((opening.min_mm-width).toFixed(4));
  return "插片 "+width+" mm，"+(gap===0?"名义间隙为零":gap<0?"开口小了 "+Math.abs(gap)+" mm":"名义总间隙 "+gap+" mm")+"。";
}
function updateGauge(){
  const opening=current?.mesh.opening;
  $("gap-report").textContent=clearance(opening)||"按插片宽度检查名义间隙";
}
$("tab-width").addEventListener("input",updateGauge);

function compareOpenings(before,after){
  if(!before.opening || !after.opening)
    return "中心开口无法可靠比较，请在 CAD 中复核配合尺寸。";
  const oldWidth=before.opening.min_mm, newWidth=after.opening.min_mm;
  const delta=Number((newWidth-oldWidth).toFixed(4));
  const change=delta===0 ? "采样值一致" : (delta>0 ? "加宽 " : "缩窄 ")+Math.abs(delta)+" mm";
  return "中心净宽 "+oldWidth+" → "+newWidth+" mm，"+change+
    "。"+clearance(after.opening)+"沿 X 方向在模型中线、25% / 50% / 75% 高度取最小值。需核对两版朝向及打印公差。";
}

function clearTrial(){
  $("tab-width").disabled=false;
  $("tab-width").value="";
  trialFile=null;
  revisionContext=null;
  previewSequence++;
  $("trial").hidden=true;
  $("revision").hidden=true;
  $("assist-status").hidden=true;
}

async function loadFrame(width,input){
  const name="frame-opening-"+width+"mm.stl";
  const response=await fetch("/"+name);
  if(!response.ok) throw Error("试装文件暂时无法读取，请重试。");
  const transfer=new DataTransfer();
  transfer.items.add(new File([await response.blob()],name,{type:"model/stl"}));
  input.files=transfer.files;
  sampleFiles.add(input.files[0]);
  return input.files[0];
}

$("use-own").addEventListener("click",()=>{
  $("file").scrollIntoView({block:"center"});
  $("file").click();
});

$("try-fit").addEventListener("click",async()=>{
  if(busy) return;
  singleChat.clear();
  clearTrial();
  $("trial").hidden=false;
  $("trial-title").textContent="正在为 6 个试装框计算排盘";
  $("plate-strip").replaceChildren();
  $("gauge").hidden=$("trial-pass").hidden=true;
  $("tab-width").value=10;
  $("trial-note").textContent="正在读取 STL 并调用切片器…";
  $("trial-next").hidden=true;
  setBusy(true);
  try {
    HTMLFormElement.prototype.reset.call($("job"));
    trialFile=await loadFrame(9,$("file"));
    $("file-name").textContent="试装框 · "+trialFile.name;
    $("minutes").value=360;
    $("fit").checked=true;
    $("parallel").checked=false;
    $("first-pieces").value=1;
    if(!await inspectUpload()) throw Error("请在制作条件中核对模型预检信息。");
    const fields=formInputs();
    const plan=await post("/api/plan",{...fields,stl:checkedModel.stl});
    acceptPlan(plan,fields,trialFile);
  } catch(error) {
    $("trial-title").textContent="试装框暂时无法排盘";
    $("trial-note").textContent=error.message;
  } finally { setBusy(false); }
});

$("manual-fit").addEventListener("click",()=>{
  $("assist-status").hidden=false;
  openRevision({model:"手动确认",previous_sha256:current.mesh.sha256},"首件试装失败",$("assist-status"));
});
$("trial-pass").addEventListener("click",()=>{
  if(inputsChanged()){
    $("trial-note").textContent="任务条件已变化，请先重新规划。";
    return;
  }
  clearTrial();
  $("recovery").checked=true;
  $("accepted").value=1;
  $("fit").checked=false;
  $("spent").value=$("minutes").value="";
  syncMilestone();
  $("minutes").dispatchEvent(new Event("input",{bubbles:true}));
  status("已填入验收 1 件。请填写累计花费、剩余时间，再运行切片。");
  $("minutes").focus();
});
$("trial-next").addEventListener("click",()=>{
  if(inputsChanged()) {
    $("trial-note").textContent="条件有变化，请先用当前条件重新运行切片。";
    return;
  }
  if($("brief-controls").hidden){
    openRevision({model:"手动确认",previous_sha256:current.mesh.sha256},"首件试装失败",$("assist-status"));
    return;
  }
  $("brief").value=clearance(current.mesh.opening) ? "第一件试装时，"+$("tab-width").value+" mm 的插片塞不进开口。余件未开打，我要换新版 STL 重新排。" :
    "首件试装尺寸不合，余件未开打。请让我上传新版 STL 重排。";
  $("brief").scrollIntoView({block:"center"});
  $("ask-agent").click();
});

async function previewRevision(){
  const seq=++previewSequence;
  const input=$("revision-file").files[0], label=$("fit-preview");
  label.textContent="";
  if(!input || !revisionContext) return;
  const previous=revisionContext.previous.mesh;
  try{
    const mesh=await post("/api/inspect",{stl:await toBase64(input),unit:$("revision-unit").value});
    if(seq===previewSequence) label.textContent=compareOpenings(previous,mesh);
  }catch(error){
    if(seq===previewSequence) label.textContent=error.message;
  }
}
$("revision-file").addEventListener("change",previewRevision);
$("revision-unit").addEventListener("change",previewRevision);
$("try-new").addEventListener("click",async()=>{
  setBusy(true);
  try{
    await loadFrame(11,$("revision-file"));
    $("revision-unit").value="mm";
    $("revision-spent").value=4;
    $("revision-minutes").value=280;
    $("revision-first").value="";
    $("revision-status").textContent="示例已花 4 元，还剩 280 分钟。请确认余盘状态，再运行新版。";
    await previewRevision();
  }catch(error){ $("revision-status").textContent=error.message; }
  finally{setBusy(false);}
});
