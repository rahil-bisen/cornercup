// Orange-soda fill for the free-trial box: a pour, a springy surface, random fizz and foam.
// Plain canvas 2D; loaded only when the contact section is near (see SodaFill.jsx).

// Spring surface: h = offset of each column from the rest line, v = its speed. Exported for the test.
export function stepSurface(h, v, dt) {
  const n = h.length;
  for (let i = 0; i < n; i++) v[i] += (-55 * h[i] - 3.2 * v[i]) * dt;
  for (let p = 0; p < 3; p++)
    for (let i = 0; i < n; i++) {
      const l = i ? h[i - 1] : h[i], r = i < n - 1 ? h[i + 1] : h[i];
      v[i] += (l + r - 2 * h[i]) * 90 * dt;
    }
  for (let i = 0; i < n; i++) h[i] += v[i] * dt;
}

export function mountSoda(box, cv, levelEl) {

  var ctx=cv.getContext('2d');if(!ctx)return function(){};
  var reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var seed=7,rnd=function(){return(seed=(seed*1664525+1013904223)>>>0)/4294967296};
  var W,H,DPR,MAXD,MAXF,MAXB,LEV,COL=8,N,h,v,bub=[],foam=[],streams=[];
  function size(){var r=box.getBoundingClientRect();W=r.width;H=r.height;DPR=Math.min(devicePixelRatio||1,W<820?1:1.5);MAXD=W<820?120:300;MAXF=W<820?200:500;MAXB=W<820?250:700;cv.width=W*DPR;cv.height=H*DPR;
    LEV=Math.max(20,(levelEl?levelEl.offsetTop:60)-52);N=Math.ceil(W/COL)+2;h=new Float32Array(N);v=new Float32Array(N);
    streams=[];var ns=Math.max(3,Math.round(W/220));for(var i=0;i<ns;i++)streams.push({x:(i+.5)*W/ns+(rnd()-.5)*80,next:rnd()})}
  // spring surface: h = offset from the rest line, solved per column with neighbour spread
  function poke(x,amt){var i=Math.round(x/COL);for(var d=-3;d<=3;d++){var j=i+d;if(j>=0&&j<N)v[j]+=amt*(1-Math.abs(d)/4)}}
  function stepSurfaceNow(dt){stepSurface(h,v,dt)}
  function restY(fill){return H-(H-LEV)*fill}
  function surf(x,t,fill){var i=Math.min(N-1,Math.max(0,Math.round(x/COL)));
    return restY(fill)+h[i]+Math.sin(x*.006+t*1.3)*5+Math.sin(x*.013-t*1.9)*3}
  function spawn(x,y,r){bub.push({x:x,y:y,r:r,v:10+rnd()*45,g:25+rnd()*35,wb:.6+rnd()*2.2,w:rnd()*6.28})}
  var lastT=null,T_HIT=.24,T_END=2.5,T_GONE=2.8,drops=[];
  function frame(t,fill){
    var dt=lastT===null?0:Math.min(.033,t-lastT);lastT=t;
    stepSurfaceNow(dt);
    var ry=restY(fill),PX=W*(W<700?.9:.86)+Math.sin(t*1.7)*5;
    // stream: the head falls in, then (after T_END) the top lets go and the tail falls away
    var head=t<T_HIT?ry*Math.pow(t/T_HIT,2):ry, top=t<T_END?-10:ry*Math.pow((t-T_END)/(T_GONE-T_END),2);
    var hitting=t>=T_HIT&&top<ry-2, flow=hitting?Math.min(1,(t-T_HIT)/.15)*(t<T_END?1:Math.max(.2,1-(t-T_END)/(T_GONE-T_END))):0;
    if(hitting&&dt){
      poke(PX,-900*dt*flow);                                                          // plunge
      for(var k=0;k<Math.round(4*flow);k++){var b0={x:PX+(rnd()-.5)*40,y:ry+4+rnd()*20,r:.5+rnd()*1.4,v:-(40+rnd()*130),g:260+rnd()*200,wb:2+rnd()*4,w:rnd()*6.28,vx:(rnd()-.5)*220};bub.push(b0)} // air dragged down
      for(k=0;k<Math.round(3*flow);k++)drops.push({x:PX+(rnd()-.5)*10,y:ry-2,vx:(rnd()-.5)*340,vy:-(160+rnd()*340),r:1.2+rnd()*2.6}); // splash
      if(rnd()<.8*flow)foam.push({x:PX+(rnd()-.5)*90,r:2+rnd()*5,life:1.5+rnd()*2.5,a:0});
    }
    if(t>T_END&&t<T_GONE&&rnd()<.5)drops.push({x:PX+(rnd()-.5)*6,y:top+rnd()*40,vx:(rnd()-.5)*20,vy:120,r:1.5+rnd()*2.5,tail:1});
    // nucleation streams: steady columns of bubbles
    // random fizz: anywhere along the bottom, random size, speed and timing
    var due=dt*W/38;while(due>0){if(rnd()<due)spawn(rnd()*W,H-rnd()*(H-ry)*.35,.4+rnd()*rnd()*2.2);due-=1}
    // ---- draw
    ctx.setTransform(DPR,0,0,DPR,0,0);ctx.clearRect(0,0,W,H);
    var path=function(off){ctx.beginPath();ctx.moveTo(0,H);for(var x=0;x<=W+COL;x+=COL)ctx.lineTo(x,surf(x,t,fill)+off);ctx.lineTo(W,H);ctx.closePath()};
    path(10);ctx.fillStyle='#b23d08';ctx.globalAlpha=.4;ctx.fill();ctx.globalAlpha=1;           // back wave
    path(0);var g=ctx.createLinearGradient(0,ry-20,0,H);g.addColorStop(0,'#ff9a3c');g.addColorStop(.12,'#f7781f');g.addColorStop(.55,'#e2560e');g.addColorStop(1,'#b13a06');ctx.fillStyle=g;ctx.fill();
    ctx.save();path(0);ctx.clip();
    // glow just under the surface
    var gl=ctx.createLinearGradient(0,ry,0,ry+90);gl.addColorStop(0,'rgba(255,214,150,.45)');gl.addColorStop(1,'rgba(255,214,150,0)');ctx.fillStyle=gl;ctx.fillRect(0,ry-30,W,130);
    // soft drifting light streaks
    ctx.globalAlpha=.05;ctx.fillStyle='#fff';
    for(var s=0;s<5;s++){var sx=((s*W/5+t*14)%(W+200))-100;ctx.beginPath();ctx.moveTo(sx,H);ctx.lineTo(sx+70,ry);ctx.lineTo(sx+100,ry);ctx.lineTo(sx+30,H);ctx.closePath();ctx.fill()}
    ctx.globalAlpha=1;
    // bubbles: grow as they rise, pop into foam at the surface
    for(var i=bub.length-1;i>=0;i--){var b=bub[i];b.v+=b.g*dt;b.y-=b.v*dt;if(b.vx){b.x+=b.vx*dt;b.vx*=1-Math.min(1,dt*1.6)}b.r=Math.min(b.r+dt*.9,4.5);
      var bx=b.x+Math.sin(t*2.4+b.w+b.y*.03)*b.wb,sy=surf(bx,t,fill);
      if(b.y-b.r<sy+2){bub.splice(i,1);if(rnd()<.35)foam.push({x:bx,r:1.5+b.r*.9,life:1.5+rnd()*2.5,a:0});if(b.r>2.5)poke(bx,-6);continue}
      ctx.beginPath();ctx.arc(bx,b.y,b.r,0,6.283);ctx.fillStyle='rgba(255,240,220,.22)';ctx.fill();
      ctx.lineWidth=.9;ctx.strokeStyle='rgba(255,255,255,.75)';ctx.stroke();
      ctx.beginPath();ctx.arc(bx-b.r*.35,b.y-b.r*.35,b.r*.28,0,6.283);ctx.fillStyle='rgba(255,255,255,.9)';ctx.fill()}
    ctx.restore();
    // foam line + foam bubbles
    ctx.beginPath();for(var x=0;x<=W+COL;x+=COL)ctx.lineTo(x,surf(x,t,fill)-1);ctx.lineWidth=6;ctx.strokeStyle='rgba(255,236,214,.6)';ctx.stroke();ctx.lineWidth=1.6;ctx.strokeStyle='rgba(255,255,255,.95)';ctx.stroke();
    for(i=foam.length-1;i>=0;i--){var f=foam[i];f.life-=dt;f.a=Math.min(1,f.a+dt*4);if(f.life<=0){foam.splice(i,1);continue}
      var fy=surf(f.x,t,fill)-f.r*.6,al=Math.min(f.a,f.life)*.85;f.x+=Math.sin(t+f.r)*dt*4;
      ctx.beginPath();ctx.arc(f.x,fy,f.r,0,6.283);ctx.fillStyle='rgba(255,246,232,'+al*.55+')';ctx.fill();ctx.lineWidth=1;ctx.strokeStyle='rgba(255,255,255,'+al+')';ctx.stroke()}
    // churned, aerated water under the impact
    if(flow>0){var cg=ctx.createRadialGradient(PX,ry+26,4,PX,ry+26,80);cg.addColorStop(0,'rgba(255,240,220,'+.55*flow+')');cg.addColorStop(1,'rgba(255,240,220,0)');ctx.fillStyle=cg;ctx.beginPath();ctx.ellipse(PX,ry+30,70,80,0,0,6.283);ctx.fill()}
    // the stream: narrows as it falls, rippling edges, glossy highlight running down
    if(head>top+4&&top<ry){
      var y0=Math.max(top,-10),y1=Math.min(head,ry+6),L=[],R=[];
      for(var y=y0;y<=y1;y+=6){var d=y+10,wd=17/Math.sqrt(1+d/70)*(t<T_END?1:Math.max(.35,1-(t-T_END)*2.2))+Math.sin(y*.09-t*38)*.9,cx2=PX+Math.sin(y*.012-t*2.2)*3*(d/300);L.push([cx2-wd,y]);R.push([cx2+wd,y])}
      ctx.beginPath();ctx.moveTo(L[0][0],L[0][1]);for(var q=1;q<L.length;q++)ctx.lineTo(L[q][0],L[q][1]);for(q=R.length-1;q>=0;q--)ctx.lineTo(R[q][0],R[q][1]);ctx.closePath();
      var sg=ctx.createLinearGradient(PX-18,0,PX+18,0);sg.addColorStop(0,'rgba(196,72,8,.9)');sg.addColorStop(.3,'rgba(255,170,90,.95)');sg.addColorStop(.42,'rgba(255,236,210,.98)');sg.addColorStop(.55,'rgba(250,128,40,.95)');sg.addColorStop(1,'rgba(176,58,6,.9)');
      ctx.fillStyle=sg;ctx.fill();
      ctx.save();ctx.clip();ctx.strokeStyle='rgba(255,255,255,.55)';ctx.lineWidth=1.4;  // flowing glints
      for(var gq=0;gq<8;gq++){var gy=((t*900+gq*137)%(y1-y0+120))+y0-60;ctx.beginPath();ctx.moveTo(PX-5,gy);ctx.lineTo(PX-4,gy+26);ctx.stroke()}
      ctx.restore();
    }
    // splash drops: arc up and fall back into the soda
    for(i=drops.length-1;i>=0;i--){var dr=drops[i];dr.vy+=1500*dt;dr.x+=dr.vx*dt;dr.y+=dr.vy*dt;
      if(dr.y>surf(dr.x,t,fill)&&dr.vy>0){drops.splice(i,1);if(dr.r>2.4)poke(dr.x,-25);continue}
      ctx.beginPath();ctx.ellipse(dr.x,dr.y,dr.r*.85,dr.r*(1+Math.min(1.2,Math.abs(dr.vy)/600)),Math.atan2(dr.vx,dr.vy)*-1,0,6.283);ctx.fillStyle='rgba(255,150,70,.95)';ctx.fill();
      ctx.beginPath();ctx.arc(dr.x-dr.r*.3,dr.y-dr.r*.3,dr.r*.35,0,6.283);ctx.fillStyle='rgba(255,255,255,.85)';ctx.fill()}
    // fewer particles on phone-sized screens (set in size())
    if(drops.length>MAXD)drops.splice(0,drops.length-MAXD);
    if(foam.length>MAXF)foam.splice(0,foam.length-MAXF);if(bub.length>MAXB)bub.splice(0,bub.length-MAXB);
  }
  size();window.addEventListener('resize',size);
  if(reduced){frame(10,1);frame(10.03,1);return function(){window.removeEventListener('resize',size)}}
  // pointer near the surface makes ripples; scrolling sloshes it
  var lastPX=null;
  var onMove=function(e){var r=box.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;
    if(lastPX!==null&&Math.abs(y-surf(x,0,1))<90)poke(x,(x-lastPX)*1.2-Math.abs(x-lastPX)*1.5);lastPX=x};var onLeave=function(){lastPX=null};box.addEventListener('pointermove',onMove);box.addEventListener('pointerleave',onLeave);
  var lastSY=window.scrollY,onScroll=function(){var d=window.scrollY-lastSY;lastSY=window.scrollY;if(vis)for(var i=0;i<N;i+=1)v[i]+=Math.max(-40,Math.min(40,d))*.6*Math.cos(i/N*Math.PI)};window.addEventListener('scroll',onScroll,{passive:true});
  var vis=false,raf=0,t0=null;
  var io=new IntersectionObserver(function(e){vis=e[0].isIntersecting;if(vis&&!raf)raf=requestAnimationFrame(loop)},{threshold:.15});io.observe(box);
  // a hidden tab stops the loop (above); coming back starts it again
  var onVis=function(){if(!document.hidden&&vis&&!raf)raf=requestAnimationFrame(loop)};document.addEventListener('visibilitychange',onVis);
  function loop(now){raf=0;if(!vis||document.hidden){lastT=null;return}if(t0===null)t0=now;var t=(now-t0)/1000,u=Math.min(1,Math.max(0,(t-T_HIT)/(T_END+.1-T_HIT)));frame(t,1-Math.pow(1-u,1.5));raf=requestAnimationFrame(loop)}
  return function(){cancelAnimationFrame(raf);io.disconnect();document.removeEventListener('visibilitychange',onVis);window.removeEventListener('scroll',onScroll);window.removeEventListener('resize',size);box.removeEventListener('pointermove',onMove);box.removeEventListener('pointerleave',onLeave)};
}
