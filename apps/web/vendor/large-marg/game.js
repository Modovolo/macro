// Sky Relay. World height increases upwards. The player position is at its feet.
const width=320, height=360, gap=54, gravity=1040, zoneFloors=10;
const zones=[
  {name:"ROOFTOPS",sky:["#101734","#473d8a","#fb856e"],rim:"#75f9d7",base:"#316383",shade:"#192949",light:"#ffda88"},
  {name:"CANOPY",sky:["#072737","#12615f","#82d990"],rim:"#caff78",base:"#49783d",shade:"#193c3d",light:"#ffe88c"},
  {name:"PRISM",sky:["#1d1042","#623490","#de79c0"],rim:"#feb1ff",base:"#8952bf",shade:"#382466",light:"#89f6ff"},
  {name:"CALDERA",sky:["#270f2c","#802d45","#fc7842"],rim:"#ffda76",base:"#aa4732",shade:"#481d35",light:"#ff9754"}
];
const zoneFor=n=>Math.floor(n/zoneFloors)%zones.length;
const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));

export function newRun(random = Math.random) {
  const floors=[{x:0,y:0,w:width,n:0}];
  const state={x:160,y:0,vx:0,vy:0,ground:0,camera:-36,top:0,score:0,combo:0,
    time:0,landed:0,over:false,floors,zone:0,spin:0,angle:0,trail:[],impactX:160,gain:0};
  let center=160, launch=0, ascent=0, sample=0;
  function populate() {
    while (floors.at(-1).y < state.camera+height) {
      const n=floors.at(-1).n+1, w=Math.max(76,128-n*2);
      const offset=(random()-.5)*(n===1?72:186);
      // Every fourth ledge asks for a deliberate change of lane.
      const shift=n%4===0?(center<160?88:-88):offset;
      center=clamp(center+shift,w/2+6,width-w/2-6);
      floors.push({x:Math.round(center-w/2),y:n*gap,w,n});
    }
  }
  populate();
  function step(dt,direction=0) {
    const s=state;
    if(s.over)return;
    s.time+=dt;
    if(direction)s.vx=clamp(s.vx+direction*dt*1050,-250,250);
    else s.vx*=Math.exp(-dt*4.2);
    if(s.ground!==null){
      // Carry lateral momentum through the bounce. Fast approaches can skip two floors.
      s.vy=392+Math.abs(s.vx)*.9;
      launch=s.time;
      ascent=s.vy/gravity;
      s.spin=s.combo>=2 ? (s.vx<0?-1:1)*(s.combo>=6 && s.vy>520?2:1) : 0;
      s.ground=null;
    }
    s.x+=s.vx*dt;
    if(s.x<15 || s.x>width-15){
      s.x=clamp(s.x,15,width-15);
      s.vx*=-.88;
    }
    const old=s.y;
    s.y+=s.vy*dt-gravity*dt*dt/2;
    s.vy-=gravity*dt;
    // Finish the rotation by the apex so even the highest catch is feet first.
    const phase=Math.min(1,(s.time-launch)/ascent);
    s.angle=phase===1?0:s.spin*2*Math.PI*phase*phase*(3-2*phase);
    if(s.vy<=0){
      for(const p of floors){
        if(old<p.y || s.y>p.y || s.x+10<p.x || s.x-10>p.x+p.w)continue;
        s.y=p.y;s.vy=0;s.ground=p.n;s.angle=0;
        s.gain=p.n-s.top;
        s.impactX=s.x;
        s.landed=s.time;
        if(s.gain>0){
          s.combo++;
          s.score+=10*s.gain*s.gain*s.combo;
          s.top=p.n;
          s.zone=zoneFor(s.top);
        }else{
          s.combo=0;
          s.trail.length=0;
        }
        break;
      }
    }
    if(s.combo>=2 && s.time>=sample){
      s.trail.push({x:s.x,y:s.y,angle:s.angle});
      if(s.trail.length>Math.min(18,5+s.combo*2))s.trail.shift();
      sample=s.time+1/60;
    }
    const rise=Math.min(85,12+s.time*.95);
    s.camera=Math.max(s.camera+(s.time>3?rise*dt:0),s.y-205);
    s.over=s.y<s.camera-24;
    while(floors[0].y<s.camera-30)floors.shift();
    populate();
  }
  return {state,step};
}

// The 17 × 14 mint mascot from the Large Marg dashboard.
const mascotPath="M3 0h2v2H3zm9 0h2v2h-2zM5 2h7v2h3v2h2v6h-2V9h-2v3H4V9H2v3H0V6h2V4h3zM2 12h3v2H2zm10 0h3v2h-3z";
const eyePath="M4 6h3v3H4zm6 0h3v3h-3z";
let silhouette,eyes;
const spectrum=["#79ffdb","#70ceff","#b48aff","#ff75c2","#ff9955","#fff08b"];

function paint(ctx,s,mode,best) {
  const rect=(x,y,w,h,color)=>{
    ctx.fillStyle=color;ctx.fillRect(Math.round(x),Math.round(y),w,h);
  };
  const label=(text,x,y,size,color='#fff',align='center')=>{
    ctx.font='bold '+size+'px monospace';ctx.textAlign=align;ctx.fillStyle=color;ctx.fillText(text,x,y);
  };
  const screen=y=>Math.round(height+s.camera-y);
  const zone=zones[s.zone];
  const sky=ctx.createLinearGradient(0,0,0,height);
  zone.sky.forEach((color,i)=>sky.addColorStop(i/2,color));
  rect(0,0,width,height,sky);
  const drift=(s.camera-s.top*gap+s.top%zoneFloors*gap)*.13;
  for(let i=1;i<=60;i++){
    const x=i*173%width,y=(i*i*31+drift+height)%height;
    rect(x,y,2,2,i%4?'#ffffff65':zone.light);
  }
  if(s.zone===0){
    for(let i=-22;i<=22;i++){
      const r=Math.round(Math.sqrt(484-i*i));
      rect(251-r,78+i,Math.min(2*r,10+Math.round((i+22)*.2)),1,'#fff2ba');
    }
    for(let j=0;j<2;j++)for(let i=0;i<15;i++){
      const y=191+j*54+(i*37+j*19)%75+drift*.48;
      rect(i*24,y,23,170,j?'#1b2049':'#39316b');
      rect(i*24+6,y-6,11,7,j?'#1b2049':'#39316b');
      for(let k=0;k<8;k++)if((k+i)%3)rect(i*24+5+(k%2)*9,y+6+Math.floor(k/2)*11,4,5,'#efa776');
    }
  }else if(s.zone===1){
    // Parallax tree trunks, hanging vines and layered leaf clusters.
    for(let i=0;i<9;i++){
      const x=i*41-10,y=(drift*1.6+i*83)%320-60;
      rect(x,0,13,360,'#12363999');rect(x+13,0,3,360,'#286157');
      rect(x+24,0,2,y+110,'#194c3f');
      for(let k=0;k<6;k++){
        rect(x+19+k%2*6,y+18*k,7,5,'#65ae65');
        rect(x-25+k*7,y+(k*17)%23,25,18,k%2?'#196258':'#217965');
      }
    }
  }else{
    // Faceted crystal spires give way to basalt columns and flowing magma.
    const hot=s.zone===3;
    for(let i=0;i<15;i++){
      const x=i*24-10,y=96+i*83%184+drift%36;
      for(let k=0;k<5;k++)rect(x+10-2*k,y+k*8,4+k*4,9,hot?'#652039':'#58347e');
      rect(x,y+40,24,230,hot?'#491e33':'#3a2867');
      rect(x+4,y+32,5,240,hot?'#7d2d37':'#724c9d');
      if(hot)for(let k=0;k<4;k++)rect(x+18,y+48+(k*63+s.time*45)%213,3,23,'#ef603d');
      else rect(x+12,y+19,3,44,'#d1a4ff80');
    }
  }
  for(const p of s.floors){
    const y=screen(p.y),z=zoneFor(p.n),palette=zones[z];
    const {rim,base,shade,light}=palette;
    rect(p.x,y,p.w,12,shade);rect(p.x+2,y+3,p.w-4,6,base);
    rect(p.x,y,p.w,3,p.n%5?rim:light);
    for(let i=4;i<p.w-7;i+=12){
      const x=p.x+i;
      if(z===0){
        rect(x,y+5,3,2,rim);rect(x+6,y+3,2,7,shade);
      }else if(z===1){
        rect(x,y+2,6,3,rim);rect(x+2,y+9,3,4+(i+p.n)%8,base);
        rect(x+4,y+12,4,3,'#91d348');
      }else if(z===2){
        for(let k=0;k<4;k++)rect(x+k,y+4+k*3,8-k*2,3,k%2?base:light);
      }else{
        rect(x,y+3,7,6,shade);rect(x+6,y+4,3,3,light);rect(x+4,y+7,3,3,'#ff6936');
      }
    }
    if(p.n && !(p.n%5)){
      rect(p.x+p.w/2-13,y+3,26,12,shade);
      label(p.n,p.x+p.w/2,y+13,10,light);
    }
  }
  const x=Math.round(s.x),y=screen(s.y);
  // Draw fading segments in world space, so the trail rises with the camera.
  for(let i=0;i<s.trail.length;i++){
    const t=s.trail[i],f=(i+1)/s.trail.length;
    ctx.save();
    ctx.translate(Math.round(t.x),screen(t.y)-14);
    ctx.rotate(t.angle);
    ctx.globalAlpha=.35+.55*f;
    const color=spectrum[Math.floor((1-f)*spectrum.length)];
    const size=Math.round(2+f*8);
    rect(-size,-size/2,size*2,size,color);
    rect((i%2?1:-1)*(19-size),-2,3,3,color);
    ctx.restore();
  }
  function mascot(cx,cy,angle,scale){
    ctx.save();
    ctx.translate(cx,cy);ctx.rotate(angle);ctx.scale(scale,scale);
    ctx.translate(-8.5,-7);
    // Rotate one solid silhouette to avoid seams between rows of pixels.
    silhouette??=new Path2D(mascotPath);
    eyes??=new Path2D(eyePath);
    ctx.strokeStyle='#0a1232';ctx.lineWidth=1.2;ctx.stroke(silhouette);
    ctx.fillStyle='#6af6cf';ctx.fill(silhouette);
    ctx.fillStyle='#090e1e';ctx.fill(eyes);
    ctx.restore();
  }
  const since=s.time-s.landed;
  if(s.combo>=2 && since<.32){
    for(let k=0;k<10;k++){
      const a=k*Math.PI/5;
      rect(s.impactX+Math.cos(a)*(15+since*85),screen(s.top*gap)+Math.sin(a)*since*75,3,3,spectrum[k%6]);
    }
  }
  if(s.gain>0 && since<.5 && (s.combo>=2 || s.gain>1)){
    const points='+'+(10*s.gain*s.gain*s.combo);
    const px=s.impactX+(s.impactX<160?42:-42),py=screen(s.top*gap)-15-since*48;
    ctx.save();
    ctx.globalAlpha=Math.min(1,(.5-since)*6);
    label(points,px+1,py+2,13,'#090e1e');
    label(points,px,py,13,'#fff4a5');
    ctx.restore();
  }
  mascot(x,y-14,s.angle,2);
  rect(0,0,width,33,'#0c1231');
  for(let i=0;i<zoneFloors;i++)rect(1+i*32,32,30,2,i<s.top%zoneFloors?zone.rim:'#374165');
  label('F '+s.top,10,15,13,zone.rim,'left');
  label(zone.name,10,27,9,'#b3c1df','left');
  label(String(s.score).padStart(6,'0'),160,22,16);
  label(s.combo>1?'×'+s.combo+' COMBO':'BEST '+best,310,21,12,s.combo>1?spectrum[s.combo%6]:zone.light,'right');
  if(mode!=='play'){
    rect(22,89,276,165,'#090f27f5');rect(22,89,276,3,zone.rim);
    mascot(160.5,122,0,3);
    label(mode==='ready'?'SKY RELAY':mode==='over'?'RUN OVER':'PAUSED',160,175,25,zone.rim);
    label(mode==='over'?'Floor '+s.top+'   Score '+s.score:'Auto-jump · Speed adds height',160,202,13);
    label(mode==='paused'?'Press P to resume':'← or → to '+(mode==='over'?'retry':'start'),160,231,14,zone.light);
  }
}
export function mountGame(section,close) {
  const doc=section.ownerDocument, win=doc.defaultView;
  const panel=doc.createElement('div');
  panel.className='game';
  panel.innerHTML=`<div><strong>Sky Relay</strong><button>Pause</button><button>Exit</button></div>
    <canvas width="320" height="360" tabindex="0" aria-label="Sky Relay. Move with arrows or A and D. Jumps automatically. P pauses. Escape exits."></canvas>
    <div class="pad"><button aria-label="Left">◀</button><button aria-label="Right">▶</button></div>
    <small>← → steer · Auto-jump · P pause · Esc exit</small>`;
  section.append(panel);
  const host=section.getRootNode().host;
  host.setAttribute("data-playing","");
  const canvas=panel.querySelector('canvas'),ctx=canvas.getContext('2d');
  const [pause,exit,...pad]=panel.querySelectorAll('button');
  const held=new Map();
  let run=newRun(),mode='ready',frame,last,best=0;
  function draw(){paint(ctx,run.state,mode,best)}
  function change(next){
    win.cancelAnimationFrame(frame);
    mode=next;held.clear();
    pause.disabled=mode==='ready'||mode==='over';
    pause.textContent=mode==='paused'?'Resume':'Pause';
    canvas.dataset.state=mode;
    draw();
    if(mode==='play'){
      last=win.performance.now();
      frame=win.requestAnimationFrame(tick);
    }
  }
  function tick(now){
    let dt=Math.min(.08,(now-last)/1000);
    last=now;
    const keys=new Set(held.values());
    while(dt>0){
      const step=Math.min(dt,1/120);
      run.step(step,Number(keys.has('right'))-Number(keys.has('left')));
      dt-=step;
    }
    best=Math.max(best,run.state.score);
    if(run.state.over)return change('over');
    draw();frame=win.requestAnimationFrame(tick);
  }
  function press(action,id){
    if(mode==='paused')return;
    if(mode!=='play'){
      if(mode==='over')run=newRun();
      change('play');
    }
    held.set(id,action);
  }
  function suspend(){if(mode==='play')change('paused')}
  pause.onclick=()=>{if(!pause.disabled)change(mode==='paused'?'play':'paused');canvas.focus()};
  exit.onclick=close;
  const keys={ArrowLeft:'left',KeyA:'left',ArrowRight:'right',KeyD:'right'};
  panel.onkeydown=e=>{
    if(e.altKey||e.metaKey||e.ctrlKey)return;
    if(!keys[e.code] && !['Escape','KeyP'].includes(e.code))return;
    e.preventDefault();e.stopPropagation();
    if(e.repeat)return;
    if(e.code==='Escape')close();
    else if(e.code==='KeyP')pause.click();
    else press(keys[e.code],e.code);
  };
  panel.onkeyup=e=>held.delete(e.code);
  pad.forEach((button,i)=>{
    const action=['left','right'][i];
    button.onpointerdown=e=>{
      e.preventDefault();canvas.focus();button.setPointerCapture(e.pointerId);
      press(action,e.pointerId);
    };
    button.onlostpointercapture=e=>held.delete(e.pointerId);
    button.onclick=e=>{if(!e.detail){canvas.focus();press(action,i);win.setTimeout(()=>held.delete(i),150)}};
  });
  const observer=new win.MutationObserver(()=>{if(host.hasAttribute('data-collapsed'))suspend()});
  observer.observe(host,{attributes:true,attributeFilter:['data-collapsed']});
  panel.onfocusout=e=>{if(!panel.contains(e.relatedTarget))suspend()};
  win.addEventListener('blur',suspend);
  doc.addEventListener('visibilitychange',suspend);
  change('ready');canvas.focus({preventScroll:true});
  return ()=>{
    win.cancelAnimationFrame(frame);
    observer.disconnect();
    win.removeEventListener('blur',suspend);
    doc.removeEventListener('visibilitychange',suspend);
    host.removeAttribute("data-playing");
    panel.remove();
  };
}
