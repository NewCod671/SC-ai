import { createCanvas } from "@napi-rs/canvas";
const width=1420;
function surface(height){
  const canvas=createCanvas(width,height),ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";ctx.fillRect(0,0,width,height);
  return {canvas,ctx};
}
function label(ctx,text,x,y,max,font="24px Arial",align="center",color="#20242a"){
  ctx.fillStyle=color;ctx.font=font;ctx.textAlign=align;ctx.fillText(String(text),x,y,Math.max(1,max));
}
// Reference 2.2 uses pink management, blue coordination and peach compliance roles.
// Build the same hierarchy from assigned people only; never reuse sample names.
export function organizationLayout(members){
  const groups=new Map();
  for(const m of members){
    if(!String(m.value||"").trim())continue;
    const key=String(m.label||"Unspecified role").trim();
    const existing=[...groups.keys()].find(k=>k.toLowerCase()===key.toLowerCase())||key;
    groups.set(existing,[...(groups.get(existing)||[]),m.value]);
  }
  const manager=[],support=[],staff=[];
  for(const [role,names] of groups){
    const entry={role,names};
    const normalizedRole=role.replace(/\s+level\s+\d+\s*$/i,"").trim();
    if(/^project manager$/i.test(normalizedRole))manager.push(entry);
    else if(/project manager assistant|key account executive/i.test(normalizedRole))support.push(entry);
    else staff.push(entry);
  }
  const cards=[],lines=[];
  const add=(role,names,x,y,w,color)=>{
    const h=48+Math.max(0,names.length)*33;
    const box={role,names,x,y,w,h,color};cards.push(box);return box;
  };
  const edge=(x1,y1,x2,y2)=>lines.push({x1,y1,x2,y2});
  const center=width/2;
  let y=20;
  let root;
  if(manager.length){const m=manager[0];root=add(m.role,m.names,center,y,420,"#FBBCB6");y+=root.h+40;}
  if(support.length){
    const supportTop=y;
    let max=0;
    support.forEach((m,i)=>{
      const x=(i+0.5)*width/support.length;
      const b=add(m.role,m.names,x,supportTop,Math.min(420,width/support.length-36),"#C3E5E5");max=Math.max(max,b.h);
      if(root){const mid=supportTop-18;edge(root.x,root.y+root.h,root.x,mid);edge(root.x,mid,x,mid);edge(x,mid,x,supportTop);}
    });
    y+=max+42;
  }
  const hub=add("Security Compliance Team",[],center,y,440,"#FDE1BB");
  if(root&&!support.length)edge(center,root.y+root.h,center,hub.y);
  if(root&&support.length){const mid=root.y+root.h+12;edge(center,root.y+root.h,center,mid);edge(center,mid,12,mid);edge(12,mid,12,hub.y-12);edge(12,hub.y-12,center,hub.y-12);edge(center,hub.y-12,center,hub.y);}
  y+=hub.h+45;
  const columns=Math.min(4,Math.max(1,staff.length));
  for(let i=0;i<staff.length;i+=columns){
    const row=staff.slice(i,i+columns);let max=0;
    for(const [j,m] of row.entries()){
      const x=(j+0.5)*width/row.length, box=add(m.role,m.names,x,y,Math.min(420,width/row.length-32),"#FDE1BB");
      const branch=y-20;edge(12,branch,x,branch);edge(x,branch,x,y);max=Math.max(max,box.h);
    }
    edge(12,hub.y+hub.h+12,12,y-20);
    y+=max+45;
  }
  if(staff.length){edge(center,hub.y+hub.h,center,hub.y+hub.h+12);edge(center,hub.y+hub.h+12,12,hub.y+hub.h+12);}
  return {width,height:Math.max(250,y+4),cards,lines};
}
export function kickoffOrganizationLayout(members){
  const people=members.filter(member=>String(member.value||"").trim());
  const role=member=>String(member.label||"").replace(/\s+level\s+\d+\s*$/i,"").trim();
  const manager=people.find(member=>/^project manager$/i.test(role(member)));
  const isSupport=member=>/project manager assistant|key account executive/i.test(role(member));
  const sideMembers=manager?people.filter(isSupport).slice(0,2):[];
  const staff=people.filter(member=>member!==manager&&!sideMembers.includes(member));
  const cards=[],lines=[],center=width/2;
  const edge=(x1,y1,x2,y2)=>lines.push({x1,y1,x2,y2});
  const card=(member,x,y,w,color)=>{
    cards.push({role:member.label,names:member.value?[member.value]:[],x,y,w,h:member.value?81:48,color});
  };
  let hubY=42;
  if(manager){
    card(manager,center,28,380,"#FBBCB6");
    for(const [index,member] of sideMembers.entries()){
      const x=index===0?222:width-222;
      card(member,x,28,350,"#C3E5E5");
      edge(center+(index===0?-190:190),68,x+(index===0?175:-175),68);
    }
    hubY=157;
    edge(center,109,center,hubY);
  }
  card({label:"Security Compliance Team"},center,hubY,390,"#FDE1BB");
  let y=hubY+110;
  const columns=Math.min(4,staff.length);
  for(let i=0;i<staff.length;i+=columns){
    const row=staff.slice(i,i+columns);
    const pitch=Math.min(348,(width-112)/row.length);
    const start=center-pitch*(row.length-1)/2;
    const branchY=y-24;
    const spine=i===0?center:24;
    edge(Math.min(spine,start),branchY,Math.max(spine,start+pitch*(row.length-1)),branchY);
    for(const [j,member] of row.entries()){
      const x=start+j*pitch;
      card(member,x,y,pitch-24,isSupport(member)?"#C3E5E5":"#FDE1BB");
      edge(x,branchY,x,y);
    }
    if(i===0){
      edge(center,hubY+48,center,branchY);
      if(staff.length>columns)edge(24,branchY,Math.min(center,start),branchY);
    }else edge(24,branchY-125,24,branchY);
    y+=125;
  }
  return {width,height:Math.max(240,staff.length?y-22:hubY+75),cards,lines};
}
export function organizationFigure(members,layoutForMembers=organizationLayout){
  const layout=layoutForMembers(members),{canvas,ctx}=surface(layout.height);
  ctx.strokeStyle="#777";ctx.lineWidth=2;
  for(const l of layout.lines){ctx.beginPath();ctx.moveTo(l.x1,l.y1);ctx.lineTo(l.x2,l.y2);ctx.stroke();}
  for(const b of layout.cards){
    const left=b.x-b.w/2;
    ctx.fillStyle="#fff";ctx.beginPath();ctx.roundRect(left,b.y,b.w,b.h,9);ctx.fill();ctx.stroke();
    ctx.fillStyle=b.color;ctx.beginPath();ctx.roundRect(left,b.y,b.w,45,9);ctx.fill();ctx.stroke();
    label(ctx,b.role,b.x,b.y+30,b.w-15,"bold 22px Arial");
    b.names.forEach((n,i)=>label(ctx,n,b.x,b.y+70+i*33,b.w-15,"21px Arial"));
  }
  return {bytes:canvas.toBuffer("image/png"),width,height:layout.height};
}
const dayMs=86400000;
function validDate(s){return /^\d{4}-\d{2}-\d{2}$/.test(String(s||""))?Date.parse(s+"T00:00:00Z"):NaN;}
export function timelineGrid(tasks){
  const rows=tasks.map(t=>{
    const segments=String(t.value||"").split(" · ");
    const dates=segments.filter(s=>Number.isFinite(validDate(s)));
    const startDate=t.startDate??dates[0]??"",endDate=t.endDate??dates[1]??"";
    return {code:t.label,activity:t.activity??segments[0],section:t.section,startDate,endDate,start:validDate(startDate),end:validDate(endDate),workingDays:t.workingDays??null};
  });
  const dated=rows.filter(r=>Number.isFinite(r.start)&&Number.isFinite(r.end)&&r.end>=r.start);
  if(!dated.length)return {rows,first:null,last:null,columns:0,step:1};
  const first=Math.min(...dated.map(r=>r.start)),last=Math.max(...dated.map(r=>r.end));
  const days=Math.floor((last-first)/dayMs)+1,step=Math.max(1,Math.ceil(days/112));
  return {rows,first,last,step,columns:Math.ceil(days/step)};
}
export function timelineFigure(phases,tasks=[]){
  const grid=timelineGrid(tasks);
  if(grid.columns){
    const height=92+grid.rows.length*44,{canvas,ctx}=surface(height);
    label(ctx,"PROJECT TIMELINE",20,34,width-40,"bold 28px Arial","left");
    const left=660,span=width-left-20;
    ctx.fillStyle="#404040";ctx.fillRect(15,48,width-30,38);
    for(const [text,x,w] of [["Code",20,75],["Description",100,310],["Start",420,115],["End",540,115]])label(ctx,text,x,73,w,"bold 19px Arial","left","#fff");
    const cols=grid.columns,cell=span/cols;
    let previousMonth="";
    for(let i=0;i<cols;i++){
      const d=new Date(grid.first+i*grid.step*dayMs),month=d.toISOString().slice(0,7);
      if(month!==previousMonth){label(ctx,month,left+i*cell+2,73,Math.min(110,span-i*cell),"17px Arial","left","#fff");previousMonth=month;}
    }
    grid.rows.forEach((r,i)=>{
      const y=88+i*44;
      ctx.fillStyle=i%2?"#F2F2F2":"#FFFFFF";ctx.fillRect(15,y,width-30,44);
      label(ctx,r.code,20,y+28,75,"20px Arial","left");
      label(ctx,r.activity,100,y+28,310,"20px Arial","left");
      label(ctx,r.startDate||"TBC",420,y+28,112,"18px Arial","left");
      label(ctx,r.endDate||"TBC",540,y+28,112,"18px Arial","left");
      if(Number.isFinite(r.start)&&Number.isFinite(r.end)&&r.end>=r.start){
        const start=(r.start-grid.first)/dayMs/grid.step,end=(r.end-grid.first)/dayMs/grid.step+1/grid.step;
        ctx.fillStyle="#70AD47";ctx.fillRect(left+start*cell,y+10,Math.max(2,(end-start)*cell),24);
      }
      ctx.strokeStyle="#D9D9D9";ctx.beginPath();ctx.moveTo(15,y+44);ctx.lineTo(width-15,y+44);ctx.stroke();
    });
    return {bytes:canvas.toBuffer("image/png"),width,height};
  }
  const height=100+phases.length*60,{canvas,ctx}=surface(height);
  const span=phases.map(p=>Number(p.value.match(/^(\d+(?:\.\d+)?) days?\b/)?.[1])||0),total=span.reduce((a,b)=>a+b,0);
  label(ctx,"PROJECT TIMELINE: indicative phase sequence (dates to be confirmed)",20,36,width-40,"bold 27px Arial","left");
  let start=0;
  phases.forEach((p,i)=>{
    const y=78+i*60;label(ctx,p.label,20,y+12,310,"22px Arial","left");
    ctx.fillStyle="#F2F2F2";ctx.fillRect(338,y-13,850,31);
    if(total){ctx.fillStyle="#70AD47";ctx.fillRect(338+850*start/total,y-13,850*span[i]/total,31);}
    start+=span[i];label(ctx,p.value,1200,y+12,200,"18px Arial","left");
  });
  return {bytes:canvas.toBuffer("image/png"),width,height};
}
