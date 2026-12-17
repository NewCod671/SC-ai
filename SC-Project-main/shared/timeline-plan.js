import {isWorkday} from "../shared/work-calendar.js";
// A proposed sequential schedule, not a record of client-agreed dates.
// Phase durations are interpreted as working days; unused days are buffers.
const DAY=86400000;
const iso=t=>new Date(t).toISOString().slice(0,10);
const weekday=isWorkday;
const nextWorkday=t=>{while(!weekday(t))t+=DAY;return t;};
function plusWorkdays(t,n){for(let i=0;i<n;i++)t=nextWorkday(t+DAY);return t;}
export function proposeTimeline(startDate,sections,tasks){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(startDate||""))throw Error("Choose the project start date.");
  const start=Date.parse(startDate+"T00:00:00Z");
  if(!Number.isFinite(start)||iso(start)!==startDate)throw Error("Choose a valid project start date.");
  if(!tasks.length||!sections.length)throw Error("Save the Manload phases and activities first.");
  const sectionIds=new Set(sections.map(s=>s.id));
  if(tasks.some(t=>!sectionIds.has(t.section_id)))throw Error("Assign every activity to a Manload phase before planning the Timeline.");
  let cursor=nextWorkday(start);
  const dates=[],groups=[];
  for(const s of sections){
    const rows=tasks.filter(t=>t.section_id===s.id);
    const duration=Number(s.duration_days);
    if(!Number.isInteger(duration)||duration<1||duration>10000)throw Error(s.section_name+": enter a positive whole-number phase duration in Manload.");
    // Use explicit task duration first; otherwise assume each assigned member can
    // work concurrently on the task, at most one person-day per working day.
    const lengths=rows.map(t=>{
      const explicit=Number(t.duration_days||0);
      if(explicit>0)return Math.ceil(explicit);
      const allocations=t.teamAllocations||[];
      const sum=allocations.reduce((n,a)=>n+Number(a.onsiteDays||0)+Number(a.offsiteDays||0),0);
      const effort=Number(t.mandays||0);
      const longest=allocations.reduce((n,a)=>Math.max(n,Number(a.onsiteDays||0)+Number(a.offsiteDays||0)),0);
      return Math.max(1,Math.ceil(allocations.length&&Math.abs(sum-effort)<0.000001?longest:effort));
    });
    const active=lengths.reduce((n,d)=>n+d,0);
    if(active>duration)throw Error(s.section_name+": estimated task durations exceed the planned phase duration. Review Manload or enter dates manually.");
    const phaseStart=cursor,phaseEnd=plusWorkdays(cursor,duration-1);
    const slack=duration-active;
    // Spread buffer between sequential tasks, or leave it at the end for a single task.
    const gaps=Math.max(1,rows.length-1);
    rows.forEach((t,i)=>{
      const end=plusWorkdays(cursor,lengths[i]-1);
      dates.push({id:t.id,startDate:iso(cursor),endDate:iso(end),workingDays:lengths[i]});
      const gap=i<rows.length-1?Math.floor(slack/gaps)+(i<slack%gaps?1:0):0;
      cursor=plusWorkdays(end,1+gap);
    });
    groups.push({id:s.id,startDate:iso(phaseStart),endDate:iso(phaseEnd),durationDays:duration,activeDays:active});
    cursor=plusWorkdays(phaseEnd,1);
  }
  return {dates,groups,startDate:iso(nextWorkday(start)),endDate:groups.at(-1).endDate};
}
