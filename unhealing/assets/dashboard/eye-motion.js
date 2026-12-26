'use strict';
(() => {
  const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
  const mouse=window.matchMedia('(hover: hover) and (pointer: fine)');
  const eyes=[...document.querySelectorAll('.watch-eye')];
  let point=null, frame=0;
  const reset=()=>{for(const eye of eyes){eye.style.setProperty('--pupil-x','0px');eye.style.setProperty('--pupil-y','0px');eye.classList.toggle('tracks',mouse.matches&&!motion.matches);}};
  reset();
  const move=()=>{frame=0;if(!point||motion.matches||!mouse.matches)return;for(const eye of eyes){const b=eye.getBoundingClientRect();const dx=(point.x-b.left-b.width*.491)/Math.max(1,b.width),dy=(point.y-b.top-b.height*.454)/Math.max(1,b.height);const length=Math.max(1,Math.hypot(dx,dy));eye.style.setProperty('--pupil-x',`${Math.max(-1,Math.min(1,dx/length))*b.width*.068}px`);eye.style.setProperty('--pupil-y',`${Math.max(-1,Math.min(1,dy/length))*b.height*.044}px`);}};
  document.addEventListener('pointermove',e=>{if(e.pointerType!=='mouse'||!mouse.matches||motion.matches)return;point={x:e.clientX,y:e.clientY};if(!frame)frame=requestAnimationFrame(move);},{passive:true});
  document.documentElement.addEventListener('pointerleave',()=>{point=null;reset();});
  motion.addEventListener('change',reset);mouse.addEventListener('change',reset);
  const c=document.getElementById('shark-field');if(!(c instanceof HTMLCanvasElement))return;
  const ctx=c.getContext('2d');if(!ctx)return;
  // Actual numeric glyphs arranged inside a shark silhouette; no external images or trackers.
  const outline=[[-150,0],[-125,-14],[-100,-16],[-70,-20],[-20,-25],[8,-62],[32,-25],[64,-18],[106,-9],[144,-2],[157,5],[138,15],[95,21],[57,22],[20,24],[-10,53],[-26,23],[-77,18],[-116,12],[-151,7],[-183,41],[-174,4],[-183,-43]];
  const shape=new Path2D();outline.forEach(([x,y],i)=>i?shape.lineTo(x,y):shape.moveTo(x,y));shape.closePath();
  const dots=[];for(let y=-62;y<=54;y+=8)for(let x=-184;x<=160;x+=8)if(ctx.isPointInPath(shape,x,y))dots.push([x,y,(x*x+y*y)%10]);
  let w=1,h=1,raf=0,last=0,active=0,clock=0;
  function resize(){const dpr=Math.min(devicePixelRatio||1,1.5);w=innerWidth;h=innerHeight;c.width=Math.max(1,Math.round(w*dpr));c.height=Math.max(1,Math.round(h*dpr));ctx.setTransform(dpr,0,0,dpr,0,0);}
  function render(t){raf=0;if(motion.matches||document.hidden){ctx.clearRect(0,0,w,h);last=0;return;}if(last&&t-last<33){raf=requestAnimationFrame(render);return;}clock+=last?Math.min(80,t-last):0;last=t;const time=clock/1000;ctx.clearRect(0,0,w,h);
    const a=time*.18;const rx=Math.max(0,w*.37),ry=Math.max(0,h*.35);const px=w/2+Math.cos(a)*rx,py=h/2+Math.sin(a)*ry;
    const angle=Math.atan2(Math.cos(a)*ry,-Math.sin(a)*rx);const scale=Math.min(.95,Math.max(.36,w/1450));
    ctx.save();ctx.translate(px,py);ctx.rotate(angle);ctx.scale(scale,scale);ctx.font='7.2px monospace';ctx.textAlign='center';ctx.textBaseline='middle';
    for(let i=0;i<dots.length;i++){const [x,y,d]=dots[i];const wave=Math.sin(time*3+x*.045)*Math.max(0,-x/180)*10;ctx.fillStyle=(i+Math.floor(time*2))%13===0?'rgba(184,255,186,.95)':'rgba(87,213,119,.62)';ctx.fillText(String((Math.abs(d)+Math.floor(time*1.3)+(i%5))%10),x,y+wave);}
    ctx.restore();raf=requestAnimationFrame(render);
  }
  function start(){if(raf)cancelAnimationFrame(raf);raf=0;last=0;resize();if(!motion.matches&&!document.hidden)raf=requestAnimationFrame(render);}
  window.addEventListener('resize',resize,{passive:true});document.addEventListener('visibilitychange',start);motion.addEventListener('change',start);start();
})();
