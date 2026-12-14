"use strict";
async function populate(d){
  if(location.origin!=="https://make.sjtu.edu.cn"||!/^\/thdprint\/upload\/?$/.test(location.pathname))return "只在学创 3D 打印上传页使用。";
  const shown=e=>e&&e.getClientRects().length>0;
  const radio=["location-","location-mobile-"].map(k=>document.getElementById(k+d.site)).find(e=>e&&shown(e.parentElement));
  if(!radio)return "学校地点未匹配，请手动复核。";
  function fields(){
    const notes=[...document.querySelectorAll("#print-notes-mobile,textarea")].filter(shown);
    const selects=[...document.querySelectorAll("select")].filter(e=>shown(e)&&["PLA-color","PLA-color-mobile"].includes(e.getAttribute("aria-label")));
    const rows=[...document.querySelectorAll("tr")].filter(r=>shown(r)&&r.querySelector("input#fileNum"));
    const qty=d.files.map(f=>{
      const match=rows.filter(r=>[...r.cells[0].querySelectorAll("span")].some(c=>c.textContent.trim()===f.name));
      if(match.length!==1)return null;
      const cell=match[0].closest("table"),headers=[...cell.querySelectorAll("thead th")];
      const idx=headers.findIndex(h=>h.innerText.includes("数量"));
      const el=match[0].cells[idx]?.querySelector("input#fileNum");return el&&(!el.max||f.qty<=Number(el.max))?el:null;
    });
    if(qty.some(e=>!e||e.disabled||e.readOnly)||new Set(qty).size!==qty.length||rows.length!==qty.length)return null;
    if(notes.length!==1||selects.length!==1||!Array.from(selects[0].options).some(o=>o.value===d.color&&!o.disabled))return null;
    return {qty,note:notes[0],color:selects[0]};
  }
  const pre=fields();
  if(!pre)return "未改动。请核对文件、数量列、PLA 和颜色，无法匹配请手填。";
  if(pre.note.value&&pre.note.value!==d.note)return "已有备注，请先人工核对。";
  if(!radio.checked)radio.click();
  await new Promise(r=>setTimeout(r,450));
  const h=fields();
  if(!radio.checked||!h)return "请核对地点。切换后字段未匹配，其余未填。";
  const set=(e,v)=>{e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}))};
  set(h.color,d.color);set(h.note,d.note);h.qty.forEach((e,i)=>set(e,d.files[i].qty));
  await new Promise(r=>setTimeout(r,400));
  const v=fields();
  return v&&radio.checked&&v.color.value===d.color&&v.note.value===d.note&&v.qty.every((e,i)=>+e.value===d.files[i].qty)?"已填写。请核对文件内容、材料、比例、数量和积分，再自行下一步。":"页面发生变化，可能仅部分写入，请逐项复核。";
}
const input=document.querySelector("#draft"),button=document.querySelector("button"),result=document.querySelector("#result"),preview=document.querySelector("pre");
let draft;
let saving=false;
function display(d){
  if(!d||d.version!==1||d.material!=="PLA"||![d.site,d.color,d.note].every(x=>typeof x==="string"&&x.length<=100)||!Array.isArray(d.files)||!d.files.length||d.files.length>5||!d.files.every(f=>f.unit==="mm"&&typeof f.name==="string"&&/\.stl$/i.test(f.name)&&Number.isInteger(f.qty)&&f.qty>0&&f.qty<=10)||new Set(d.files.map(f=>f.name)).size!==d.files.length)throw Error();
  preview.textContent=[d.site+" · PLA · "+d.color,...d.files.map(f=>f.name+" × "+f.qty),d.note].join("\n");draft=d;button.disabled=false;
}
async function init(){
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(tab.url?.startsWith("https://120.26.65.45:80/")){
    saving=true;input.hidden=true;
    button.textContent="暂存申请，不含 STL 文件";
    const [r]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:()=>document.querySelector("#school-order[open]")?.dataset.draft});
    if(!r.result){result.textContent="请先用自己的毫米制 STL 打开 PLA 表单草稿。";return}
    display(JSON.parse(r.result));
  }else if(tab.url?.startsWith("https://make.sjtu.edu.cn/thdprint/upload")){
    const {order}=await chrome.storage.session.get("order");
    if(order&&Date.now()<order.until){display(order.d);result.textContent="已读取暂存草稿，请核对后再填入。"}
    else await chrome.storage.session.remove("order");
  }
}
init().catch(()=>result.textContent="暂时无法读取。请使用同名毫米制 PLA 文件，各 1–10 件，或手填。");
input.onchange=async()=>{
  draft=null;button.disabled=true;preview.textContent=result.textContent="";
  try{
    if(!input.files.length||input.files[0].size>16000)throw Error();
    const d=JSON.parse(await input.files[0].text());
    display(d);
  }catch{result.textContent="仅支持起造导出的毫米制 PLA 申请文件。"}
};
button.onclick=async()=>{
  button.disabled=true;
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    if(saving){
      if(!tab.url?.startsWith("https://120.26.65.45:80/"))throw Error();
      await chrome.storage.session.set({order:{until:Date.now()+900000,d:draft}});
      result.textContent="已暂存，15 分钟内可用。请到学校上传页选择相同文件，再打开助手。";return;
    }
    if(!tab.url?.startsWith("https://make.sjtu.edu.cn/thdprint/upload"))throw Error();
    const [r]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:populate,args:[draft]});
    result.textContent=r.result;if(r.result?.startsWith("已填写"))await chrome.storage.session.remove("order");
  }catch{result.textContent="请在学校上传页打开助手，核对后手动补填。"}
  finally{button.disabled=false}
};
