"use strict";
(()=>{
  // The miniature and the full planner share STL bytes and machine settings.
  const glance=$("glance"),once=$("only-once"),inspect=$("inspect-demo");
  let seq=0,wait;
  const memo=new Map();
  function preview(){
    const ticket=++seq;
    clearTimeout(wait);
    const settings={...demoSettings(),goal:"finish",work:60,pickup:10,budget:60,minutes:240,off_a:false,
      support:false,records:recordsBySupport.false.slice(),tasks:[]};
    const key=JSON.stringify(settings);
    glance.setAttribute("aria-busy","true");
    $("machine-note").textContent=settings.off_b?"只有 A 可用，等 15–35 分钟":settings.wait_a?"两台各等 120 分钟":"A 等 15–35 分钟，B 等 20 分钟";
    glance.textContent="正在比较排法…";
    wait=setTimeout(async()=>{
      try{
        const list=await demoParts();
        const plan=memo.get(key)??await computeTeam(list,settings,true);
        if(memo.size>12)memo.clear();
        memo.set(key,plan);
        if(ticket!==seq)return;
        const {best,minutes}=plan,[,alt]=planComparison(plan);
        const gain=alt.finish-best.finish,slack=minutes-best.finish;
        const row=make("div","","mini-times");
        row.append(make("strong",slack<0?"赶不上，晚 "+(-slack)+" 分钟":slack?"来得及，还剩 "+slack+" 分钟":"刚好赶上，没有余量"),
          make("em",gain>0?"省 "+gain+" 分钟":gain===0?"两种排法用时相同":"慢 "+(-gain)+" 分钟"));
        row.classList.toggle("late",slack<0);
        glance.replaceChildren(row,make("p",whyThisPlan(plan,list)),scheduleGraphic(plan,list,true),make("small","样机模拟 · 每趟取件 "+plan.pickup+" 分钟。查看完整方案核对工坊开放时间。"));
      }catch(e){
        if(ticket!==seq)return;
        const retry=make("button","重新试算","quiet");retry.onclick=preview;
        glance.replaceChildren(make("span","暂时无法试算，请检查连接。"),retry);
      }finally{if(ticket===seq)glance.removeAttribute("aria-busy")}
    },100);
  }
  for(const b of document.querySelectorAll(".case-switch button"))b.addEventListener("click",preview);
  once.onchange=preview;
  inspect.onclick=()=>$("team-demo").click();
  const sync=()=>{inspect.disabled=$("team-demo").disabled};
  new MutationObserver(sync).observe($("team-demo"),{attributes:true,attributeFilter:["disabled"]});sync();
  new MutationObserver(()=>{if(document.body.dataset.view==="home")preview()}).observe(document.body,{attributes:true,attributeFilter:["data-view"]});
  preview();

  // Orthographic drawing of the three public binary meshes only. No GPU, no animation loop.
  const canvas=$("blueprint"),ctx=canvas.getContext("2d");
  const stage=canvas.parentElement;
  $("view-parts").onclick=()=>$("parts-view").showModal();
  const tabs=stage.querySelector(".part-key");
  let angle=0.55,tilt=.51,focus=-1,frame,origin;
  function binary(buffer){
    const d=new DataView(buffer),n=d.getUint32(80,true);
    if(!n||n>128||84+n*50!==d.byteLength)throw Error("无可用示例网格");
    const vertices=Array.from({length:n*3},(_,j)=>[0,1,2].map(k=>d.getFloat32(96+Math.floor(j/3)*50+(j%3)*12+k*4,true)));
    const mid=[0,1,2].map(i=>{
      const values=vertices.map(v=>v[i]);return (Math.min(...values)+Math.max(...values))/2;
    });
    return vertices.map(p=>p.map((v,i)=>v-mid[i]));
  }
  async function view(){
    const list=await demoParts();
    const shapes=await Promise.all(list.map(async p=>binary(await p.file.arrayBuffer())));
    const size=canvas.width/620;
    ctx.scale(size,size);
    const colors=[["#93122f","#d71f3f","#ff5864","#ffabb3"],["#7d8593","#b4c1ce","#fffaf1","#ffffff"],["#912b32","#e85542","#ff9574","#ffd5ad"]];
    const layers=[[0,-17,24],[0,-17,2],[-25,35,9],[-25,35,0],[16,35,11],[16,35,0]];
    function draw(){
      frame=0;ctx.clearRect(0,0,620,380);
      const c=Math.cos(angle),s=Math.sin(angle),h=Math.sin(tilt),v=Math.cos(tilt);
      const project=([x,y,z])=>[310+(x*c+y*s)*3.05,210+((y*c-x*s)*h-z*v)*3.05,(y*c-x*s)*v+z*h];
      function path(points){
        ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));
      }
      ctx.lineWidth=.7;
      for(let k=-180;k<=180;k+=10){
        ctx.strokeStyle=k%50?"#b9cbe31a":"#c2d0ef36";
        for(const points of [[[k,-160,-8],[k,160,-8]],[[-160,k,-8],[160,k,-8]]]){
          path(points.map(project));ctx.stroke();
        }
      }
      ctx.setLineDash([5,4]);ctx.strokeStyle="#ffbcb280";
      for(const x of [-71,71])for(const y of [-35.5,1.5]){
        path([[x,y,-8],[x,y,37]].map(project));ctx.stroke();
      }
      ctx.setLineDash([]);
      const objects=layers.map((xyz,i)=>({xyz,idx:Math.floor(i/2),z:project(xyz)[2]}));
      for(const {xyz,idx} of objects.sort((a,b)=>a.z-b.z)){
        const points=shapes[idx].map(p=>project(p.map((a,i)=>a+xyz[i])));
        const palette=colors[idx],faces=[],edges=new Map();
        ctx.save();
        ctx.globalAlpha=focus<0||focus===idx?1:.22;
        for(let i=0;i<points.length;i+=3){
          const pts=points.slice(i,i+3),[a,b,d]=pts;
          const u=b.map((x,k)=>x-a[k]),w=d.map((x,k)=>x-a[k]);
          const cross=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]];
          if(cross[2]<=.0001)continue;
          const norm=cross.map(x=>x/Math.hypot(...cross));
          const tint=norm[1]<-.5?2:norm[0]<0?1:0;
          const outlines=pts.map((p,k)=>{
            const q=pts[(k+1)%3],key=[p.join(),q.join()].sort().join("/");
            const old=edges.get(key);
            if(old&&old.norm.every((a,j)=>Math.abs(a-norm[j])<.0001))old.line=false;
            else edges.set(key,{norm,line:true});
            return edges.get(key);
          });
          faces.push({pts,tint,outlines,z:a[2]+b[2]+d[2]});
        }
        for(const {pts,tint,outlines} of faces.sort((a,b)=>a.z-b.z)){
          const gradient=ctx.createLinearGradient(90,20,530,300);
          gradient.addColorStop(0,palette[Math.min(3,tint+1)]);gradient.addColorStop(.61,palette[tint]);gradient.addColorStop(1,palette[tint]);
          path(pts);ctx.closePath();ctx.fillStyle=gradient;ctx.fill();ctx.strokeStyle=gradient;ctx.lineWidth=.85;ctx.stroke();
          ctx.strokeStyle=palette[3]+"b8";ctx.lineWidth=.85;
          outlines.forEach((edge,k)=>{if(edge.line){path([pts[k],pts[(k+1)%3]]);ctx.stroke()}});
        }
        ctx.restore();
      }
      const labels=[[0,[-53,-7,31],70,76],[1,[-35,35,11],103,299],[2,[24,35,14],504,286]];
      for(const [id,point,x,y] of labels){
        if(focus>=0&&focus!==id)continue;
        const [a,b]=project(point);
        ctx.strokeStyle="#ffffffa8";ctx.lineWidth=1;path([[a,b],[x+33,y],[x,y]]);ctx.stroke();
        ctx.fillStyle="#fff";ctx.beginPath();ctx.arc(a,b,3.4,0,Math.PI*2);ctx.fill();
        ctx.font="600 14px Microsoft YaHei,sans-serif";ctx.fillText(list[id].name+" × 2",x-8,y-8);
      }
    }
    const refresh=()=>{if(!frame)frame=requestAnimationFrame(draw)};
    function select(n){
      focus=focus===n?-1:n;
      $("part-help").textContent=["展示支架最后装，前面的装配不用等它。","定位框用于对齐，开工前要先拿到两个。","垫块用于调整高度，开工前要先拿到两个。"][focus]||"拖动可旋转，点零件名称查看它对装配的影响。";
      [...tabs.children].forEach((t,i)=>t.setAttribute("aria-pressed",String(i===focus)));
      refresh();
    }
    for(const [i,item] of list.entries()){
      const button=make("button",item.name);
      button.type="button";button.onclick=()=>select(i);
      button.setAttribute("aria-pressed","false");tabs.append(button);
    }
    canvas.onpointerdown=e=>{
      if(!e.isPrimary)return;
      canvas.setPointerCapture(e.pointerId);origin=[angle,tilt,e.clientX,e.clientY];
    };
    canvas.onpointermove=e=>{
      if(!origin||!canvas.hasPointerCapture(e.pointerId))return;
      angle=Math.max(.12,Math.min(1.28,origin[0]+(e.clientX-origin[2])*.009));
      tilt=Math.max(.33,Math.min(.75,origin[1]-(e.clientY-origin[3])*.005));refresh();
    };
    canvas.onlostpointercapture=()=>origin=null;
    $("reset-model").onclick=()=>{angle=.55;tilt=.51;select(-1)};
    draw();
  }
  view().catch(()=>{stage.replaceChildren(make("p","零件模型暂时没有载入，请刷新页面重试。"))});
})();
