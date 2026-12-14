"use strict";
(()=>{
  const steps=[
    ["排打印顺序","哪几件先打，才能早点开工？","M3 5h18M3 12h12M3 19h7M17 18l2 2 4-6"],
    ["和起造聊聊","下午有课，只跑一趟行吗？","M3 4h18v13H9l-6 4zM7 9h10M7 13h6"],
    ["首件换版","孔太小，换个框再算剩余件。","M20 8a9 9 0 1 0 0 9M20 3v6h-6M9 9h6v6H9z"],
    ["准备校内申请","带入件数、材料和工艺备注。","M5 2h10l4 4v16H5zM9 11h6M9 16h4M14 2v5h5"]
  ];
  let step=0,active=false,collapsed=false;
  try{collapsed=localStorage.getItem("qizao-guide")==="hide"}catch{}
  function collapse(value){
    collapsed=value;
    $("launch").hidden=value;
    try{localStorage.setItem("qizao-guide",value?"hide":"show")}catch{}
  }
  collapse(collapsed);
  $("skip-tour").onclick=()=>collapse(true);
  const reveal=id=>$(id).scrollIntoView({block:"start"});
  function stop(){active=false;$("walk").hidden=true}
  $("walk-end").onclick=stop;
  const tabs=[];
  steps.forEach(([title,desc,path],i)=>{
    const card=make("button","","tour-card");
    card.innerHTML='<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+path+'"/></svg><small>0'+(i+1)+'　↗</small>';
    card.append(make("strong",title),make("span",desc));
    card.onclick=()=>begin(i);
    $("tour-cards").append(card);
    const tab=make("button",(i+1)+" "+["排程","对话","换版","申请"][i]);
    tab.onclick=()=>visit(i);
    tabs.push(tab);$("walk-tabs").append(tab);
  });
  function visit(i){
    if(working||!teamPlan||!demoTeam)return;
    if(i!==2&&!$("team-replacement").hidden){
      if(!confirm("离开换版会清除还没试算的修改，继续吗？"))return;
      $("team-new-cancel").click();
    }
    step=i;active=true;$("walk").hidden=false;
    tabs.forEach((t,n)=>t.setAttribute("aria-pressed",String(n===i)));
    render();
    reveal(pending?"team-draft":["team-result","team-chat","team-chat","team-result"][i]);
  }
  function render(){
    if(!active)return;
    if(!teamPlan){$("walk").hidden=true;return}
    $("walk").hidden=false;
    if(!demoTeam||$("team").hidden){stop();return}
    const {best}=teamPlan;
    const [reference,baseline]=comparisonFor(teamPlan);
    const tip=$("walk-tip"),go=$("walk-go");
    function prompt(text,label,fn){
      tip.textContent=text;go.textContent=label;
      go.onclick=()=>{if(!working&&teamPlan)fn()};
    }
    if(pending){
      prompt("有一份新试算。对比工期和费用，确认采用或保留原计划后再继续。","查看差异",()=>reveal("team-draft"));return;
    }
    if(step===0){
      prompt(reference+" → 当前方案 · 样机完工 "+baseline.finish+" → "+best.finish+" 分钟。能否按时取到，请看下方校内时段。","下一步 · 对话",()=>visit(1));
    }else if(step===1){
      prompt("点「只能取一次呢」让起造试算，或输入自己的要求。接下来假设第一个定位框装不上。","下一步 · 换版",()=>visit(2));
    }else if(step===2){
      const idx=parts.findIndex(p=>p.file.name==="frame-opening-9mm.stl"&&!p.done);
      if(idx<0){
        prompt("请核对新版排程，再准备校内申请。","下一步 · 申请",()=>visit(3));return;
      }
      const frame=parts[idx],left=parts.reduce((n,p)=>n+(p.done?0:p.qty),0)-1;
      if(!$("team-replacement").hidden){
        prompt("可选 11 mm 样例或上传新版。核对数量、余款和时间，勾选确认后试算。","查看换版表",()=>reveal("team-replacement"));return;
      }
      prompt(frame.qty>1?"10 mm 插片塞不进 9 mm 开口。要补足合格件，还是只打剩余 "+left+" 件？":"如果定位框装不上，请换版并核对待打数量。",frame.qty>1?"换定位框":"核对数量",()=>{
        replacement(idx+1);

        render();reveal("team-replacement");
      });
    }else{
      prompt("核对取件时段，用一句话填写颜色和备注。案例仅预览，学校平台不会收到订单。","打开草稿",()=>openOrder(true,"学创 C101，白色，孔朝上，"+(teamPlan.one_trip?"一次取齐。":"可分批取件。")));
    }
  }
  for(const name of ["one-case","two-case","rush-case"])$(name).onclick=()=>{
    for(const key of ["one-case","two-case","rush-case"])$(key).setAttribute("aria-pressed",String(key===name));
    $("drop-note").textContent=name==="rush-case"?"高峰案例 · 两台样机都等 120 分钟。看看大件应该交给谁。":name==="two-case"?"双机案例 · A 等 15–35 分钟，B 等 20 分钟。切换后运行案例。":"单机案例 · A 等 15–35 分钟，B 停用。切换后运行案例。";
  };
  const start=$("team-demo");
  async function begin(i){
    if(start.disabled||working||busy)return;
    if(parts.length&&!demoTeam&&!confirm("体验案例会替换当前多零件清单，继续吗？"))return;
    stop();openView("work");
    await demo();
    if(teamPlan&&demoTeam&&!$("team").hidden&&document.body.dataset.view==="work"&&i!==null)visit(i);
  }
  start.onclick=()=>begin(collapsed?null:0);
  $("team-new-example").addEventListener("click",()=>{
    if(active&&step===2)requestAnimationFrame(()=>reveal("team-new-count"));
  });
  $("tour-toggle").onclick=()=>{
    if(document.body.dataset.view==="work"&&demoTeam&&teamPlan&&!$("team").hidden)visit(active?step:0);
    else{openView("home");collapse(false);reveal("launch")}
  };
  const enable=()=>{for(const b of $("tour-cards").children)b.disabled=start.disabled||working||busy};
  new MutationObserver(enable).observe(start,{attributes:true,attributeFilter:["disabled"]});enable();
  for(const id of ["team","team-replacement","team-result","team-draft"]){
    new MutationObserver(render).observe($(id),{childList:true,attributes:true,attributeFilter:["hidden"]});
  }
  new MutationObserver(()=>{
    const metric=$("team-result").querySelector(".plan-metrics");
    if(!metric||!teamPlan||$("finish-chart"))return;
    const {best,minutes,work,tasks,pickup,one_trip}=teamPlan;
    const [reference,baseline]=comparisonFor(teamPlan);
    const chart=make("div");chart.id="finish-chart";
    const scale=Math.max(best.finish,baseline.finish,1);
    const heading=make("header");
    heading.append(make("strong","时间用在哪儿？"),make("small","样机估算 · 从现在起算"));
    chart.append(heading);
    if(reference==="逐件派单"){
      chart.append(make("p","相同设备、相同等待。逐件派单会把急件先交给最早能打完的机器，起造同时考虑后面的大件。","dispatch-note"));
    }
    const checked=[];
    for(const [name,r] of [[reference,baseline],["当前方案",best]]){
      const row=make("section","","time-row"),track=make("div","","ruler");
      const segment=(start,end,cls,title)=>{
        if(end<=start)return;
        const band=make("span","",cls);
        band.style.left=100*start/scale+"%";
        band.style.width=100*(end-start)/scale+"%";
        band.title=title+" "+start+"–"+end+" 分钟";
        track.append(band);
      };
      segment(0,r.full,"machine-band","等待取齐");
      const jobs=tasks.length?r.steps:[{start:r.kit,end:r.kit+work}];
      for(const j of jobs)segment(j.start,j.end,"work-band","装配与联调");
      if(minutes<=scale){
        const marker=make("span","","deadline-mark");
        marker.style.left=100*minutes/scale+"%";marker.title="第 "+minutes+" 分钟截止";
        track.append(marker);
      }
      row.append(make("span",name),track,make("b",r.finish+" 分"));chart.append(row);
      const full=Math.max(0,...r.batches.map(b=>b.end+pickup));
      const arrivals=r.batches.filter(b=>parts[b.part-1].needed).map(b=>one_trip?full:b.end+pickup);
      const kit=tasks.length?Math.min(...jobs.map(j=>j.start)):Math.max(0,...arrivals);
      const finish=Math.max(full,...jobs.map(j=>j.end));
      checked.push([full===r.full&&kit===r.kit&&finish===r.finish,
        name+" · 第 "+kit+" 分开工，第 "+full+" 分取齐，第 "+finish+" 分完工"]);
    }
    chart.append(make("small","灰蓝为等待取齐，红色为装配与联调。"+(minutes<=scale?"虚线为第 "+minutes+" 分钟截止。":"截止时间在图外。")));
    const audit=make("details");
    const ok=checked.every(([v])=>v);
    audit.append(make("summary",ok?"查看时间复算 · "+teamPlan.checked+" 种排法参与比较":"时间复算不一致，请重新规划"));
    for(const [,t] of checked)audit.append(make("p",t));
    audit.append(make("p","完工取最后一件到手和最后一道工序结束的较晚时刻。这里仅复算时间，不含校内闭馆等待。"));
    if(!ok){audit.open=true;audit.className="error"}
    chart.append(audit);
    const alt=teamPlan.suggestions.find(x=>typeof x.changes.one_trip==="boolean");
    if(alt){
      const change=alt.finish-best.finish;
      const label=one_trip?"如果能分批取呢？":"如果只能跑一趟？";
      chart.append(smartButton(label+"  "+(change===0?"工期相同":(change>0?"晚 ":"早 ")+Math.abs(change)+" 分钟")+" · 试算 →",()=>propose(alt.changes),"test-trip"));
    }
    metric.after(chart);
  }).observe($("team-result"),{childList:true});
})();
