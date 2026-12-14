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
    const {baseline,best,minutes}=teamPlan;
    const tip=$("walk-tip"),go=$("walk-go");
    function prompt(text,label,fn){
      tip.textContent=text;go.textContent=label;
      go.onclick=()=>{if(!working&&teamPlan)fn()};
    }
    if(pending){
      prompt("有一份新试算。对比工期和费用，确认采用或保留原计划后再继续。","查看差异",()=>reveal("team-draft"));return;
    }
    if(step===0){
      const gap=minutes-best.finish;
      prompt("清单顺序 "+baseline.finish+" 分钟，当前方案 "+best.finish+" 分钟。"+(gap>=0?"还剩 "+gap:"超时 "+(-gap))+" 分钟。试试只取一次会怎样？","下一步 · 对话",()=>visit(1));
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
      prompt("10 mm 插片塞不进 9 mm 开口。首件不补打，定位框还要 "+(frame.qty-1)+" 件，全队余 "+left+" 件。",frame.qty>1?"换定位框":"核对数量",()=>{
        replacement(idx+1);
        if(frame.qty>1)$("team-new-count").value=frame.qty-1;
        render();reveal("team-replacement");
      });
    }else{
      prompt("核对取件时段，用一句话填写颜色和备注。案例仅预览，学校平台不会收到订单。","打开草稿",()=>openOrder(true,"学创 C101，白色，孔朝上，"+(teamPlan.one_trip?"一次取齐。":"可分批取件。")));
    }
  }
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
    const {best,baseline,minutes}=teamPlan;
    const chart=make("div");chart.id="finish-chart";
    const max=Math.max(best.finish,baseline.finish,minutes,1);
    for(const [name,end] of [["清单顺序",baseline.finish],["当前方案",best.finish]]){
      const row=make("div"),track=make("div"),bar=make("i");
      bar.style.width=100*end/max+"%";
      track.style.setProperty("--due",100*minutes/max+"%");
      track.append(bar);row.append(make("span",name),track,make("b",end+" 分"));chart.append(row);
    }
    chart.append(make("small","竖线为 "+minutes+" 分钟截止点 · 样机估算，未计闭馆等待"));
    metric.after(chart);
  }).observe($("team-result"),{childList:true});
})();