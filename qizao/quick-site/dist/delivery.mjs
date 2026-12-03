export function compareDelivery(evidence, delay) {
  const {conditions} = evidence;
  const routes=evidence.routes.map(route=>{
    const tracks=route.tracks.map(track=>{
      const shift=track.id==="large"?delay:0;
      return {...track,queue:[track.queue[0]+shift,track.queue[1]+shift],batches:track.batches.map(batch=>({
        ...batch,latest_start:batch.latest_start+shift,latest_end:batch.latest_end+shift
      }))};
    });
    const batches=tracks.flatMap(track=>track.batches);
    const ordered=batches.slice().sort((a,b)=>a.latest_end-b.latest_end);
    let delivered=0;
    const first=ordered.find(batch=>(delivered+=batch.pieces)>=conditions.milestone.pieces).latest_end;
    return {...route,tracks,first_upper:first,upper_minutes:Math.max(...batches.map(batch=>batch.latest_end))};
  });
  const affordable=routes.filter(route=>route.cost<=conditions.budget && route.upper_minutes<=conditions.minutes);
  const best=affordable.filter(route=>route.first_upper<=conditions.milestone.minutes)
    .sort((a,b)=>a.cost-b.cost || a.upper_minutes-b.upper_minutes || a.id.localeCompare(b.id))[0]||null;
  const fastest=affordable.sort((a,b)=>a.first_upper-b.first_upper || a.cost-b.cost)[0]||null;
  return {best,fastest,reference:routes.find(route=>route.id===evidence.normal),
    extension:best||!fastest?0:fastest.first_upper-conditions.milestone.minutes};
}
