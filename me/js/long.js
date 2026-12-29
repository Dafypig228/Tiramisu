/* ---- the sheet is him: a long marmot with the numbers on his belly. Longer list, longer marmot ---- */
function longMarmot(){const box=$('#bod'),svg=$('#fur'),btn=$('#hd'),still=matchMedia('(prefers-reduced-motion:reduce)').matches,BT=178,F='var(--fur)';
 svg.innerHTML=`<g fill="${F}" stroke="var(--ln)" stroke-width="8.5" stroke-linecap="round" stroke-linejoin="round"><path/><path/><path/></g><path fill="#FFF8EC"/><g fill="none" stroke="var(--ln)" stroke-width="8.5" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="7"/><path fill="#fff" stroke-width="7"/><path/><path fill="var(--ln)"/><path/><path/></g><g id="lg1" fill="none" stroke="var(--ln)" stroke-linecap="round" stroke-linejoin="round"></g>`;let worn=[];const G1=svg.querySelectorAll('g')[1],G2=svg.querySelector('#lg1');
 const[eaL,eaR,body,belly,toes,teeth,lip,nose,eL,eR]=svg.querySelectorAll('path'),N=n=>n.toFixed(1);
 let W=0,H=0,h=0,vh=0,q=1,vq=0,tq=1,lx=0,ly=0,mx=0,my=0,ear=0,shut=0,on=false,last=0,t=0,seen=-9e9;
 const D=(x,y,cx)=>N(cx+(x-210)*(1+(1-q)*.35))+' '+N(140-(140-y)*q+6),tr=(d,cx,dx=0,dy=0)=>d.replace(/(-?[\d.]+) (-?[\d.]+)/g,(_,x,y)=>D(+x+dx,+y-96+dy,cx));
 function draw(){const L=6,R=W-6,B=h-6,cx=Math.round(W>800?W*.725:W*.68),dl=cx-L,dr=R-cx,s=(k,d,f)=>N(cx+k*(110+f*(d-110))),y=v=>N(140-(140-v)*Math.min(1.08,q)+6),e=ear*9;
  const side=(k,d)=>[`C${N(cx+k*60)} ${y(0)} ${N(cx+k*98)} ${y(22)} ${N(cx+k*110)} ${y(68)}`,`C${N(cx+k*121)} ${y(106)} ${s(k,d,.2)} ${y(116)} ${s(k,d,.5)} ${y(122)}`,`C${s(k,d,.82)} ${y(129)} ${N(cx+k*d)} ${y(142)} ${N(cx+k*d)} ${y(200)}`];
  // right side down, along the bottom, and back up the left
  const l=side(-1,dl),up=[[N(L),y(200)],l];
  body.setAttribute('d',`M${N(cx)} ${y(0)}${side(1,dr).join('')}L${R} ${N(B-64)}Q${R} ${N(B)} ${R-64} ${N(B)}L${L+64} ${N(B)}Q${L} ${N(B)} ${L} ${N(B-64)}L${L} ${y(200)}C${L} ${y(142)} ${s(-1,dl,.82)} ${y(129)} ${s(-1,dl,.5)} ${y(122)}C${s(-1,dl,.2)} ${y(116)} ${N(cx-121)} ${y(106)} ${N(cx-110)} ${y(68)}C${N(cx-98)} ${y(22)} ${N(cx-60)} ${y(0)} ${N(cx)} ${y(0)}Z`);
  belly.setAttribute('d',`M${L+62} ${BT}L${R-62} ${BT}Q${R-20} ${BT} ${R-20} ${BT+42}L${R-20} ${N(B-72)}Q${R-20} ${N(B-34)} ${R-58} ${N(B-34)}L${L+58} ${N(B-34)}Q${L+20} ${N(B-34)} ${L+20} ${N(B-72)}L${L+20} ${BT+42}Q${L+20} ${BT} ${L+62} ${BT}Z`);
  toes.setAttribute('d',[L+74,L+100,R-100,R-74].map(x=>`M${x} ${N(B-1)}v-15`).join(''));
  eaL.setAttribute('d',tr('M110 132C92 118 96 94 116 94 130 94 136 106 134 118',cx,-e,e*.6));eaR.setAttribute('d',tr('M286 118C284 106 292 94 306 94 326 94 328 120 310 134',cx,e,e*.6));
  teeth.setAttribute('d',tr('M192 206L192 230C192 235 194 238 198 238L222 238C226 238 228 235 228 230L228 206M210 206L210 236',cx,lx*1.2,ly));lip.setAttribute('d',tr('M170 198C184 212 200 210 210 198 220 210 236 212 250 198',cx,lx*1.2,ly));nose.setAttribute('d',tr('M194 172C196 162 224 162 226 172 224 182 216 186 210 186 204 186 196 182 194 172Z',cx,lx*1.3,ly*1.2));
  for(const[p,x]of[[eL,142],[eR,278]]){const c=D(x+lx,68+ly,cx).split(' ').map(Number);p.setAttribute('d',shut?`M${c[0]-9} ${c[1]}q9 5 18 0`:`M${c[0]} ${c[1]}h.01`);p.setAttribute('stroke-width',shut?7:15)}
  for(const g of worn)g.e.setAttribute('d',tr(g.d,cx));btn.style.left=cx-125+'px'}
 const dress=()=>{worn.forEach(g=>g.e.remove());worn=gear().map(g=>{const e=document.createElementNS('http://www.w3.org/2000/svg','path');e.setAttribute('fill',g.f||'none');e.setAttribute('stroke-width',g.w*.93);if(g.s)e.setAttribute('stroke',g.s);g.ink?G2.append(e):G1.insertBefore(e,teeth);return{e,d:g.d}});if(W)draw()};DRESS.push(dress);dress();
 function size(){const w=box.offsetWidth,g=box.offsetHeight;if(!w||(w==W&&g==H))return;const first=!H;W=w;H=g;svg.setAttribute('width',w);svg.setAttribute('height',g);if(first||still||!on)h=g;draw()}
 const loop=n=>{if(!on)return;requestAnimationFrame(loop);let d=Math.min(.05,(n-last)/1000||0);last=n;t+=d;
  for(let k=d;k>0;k-=.01){const s=Math.min(k,.01);vh+=((H-h)*420-vh*27)*s;h+=vh*s;vq+=((tq+.012*Math.sin(t*1.3)-q)*190-vq*9)*s;q+=vq*s}
  const e=1-Math.exp(-d*3);const idle=n-seen>3500;lx+=((MARMOT.look?idle?-15:mx*15:0)-lx)*e;ly+=((MARMOT.look?idle?8:my*8:0)-ly)*e;ear*=Math.exp(-d*6);draw()};
 new ResizeObserver(size).observe(box);size();
 if(still)return;
 new IntersectionObserver(z=>{const v=z[0].isIntersecting;if(v&&!on){on=true;last=performance.now();requestAnimationFrame(loop)}else if(!v)on=false}).observe(box);
 addEventListener('pointermove',e=>{seen=performance.now();const r=btn.getBoundingClientRect();mx=Math.max(-1,Math.min(1,(e.clientX-r.left-r.width/2)/420));my=Math.max(-1,Math.min(1,(e.clientY-r.top-r.height/2)/300))},{passive:true});
(function blink(){const[a,b]=MARMOT.pace[MARMOT.mood][0];setTimeout(()=>{if(on&&tq==1){shut=1;setTimeout(()=>shut=0,130);if(Math.random()<.35)ear=1}blink()},a+Math.random()*(b-a))})();
 let tm;btn.onclick=()=>{tq=.62;shut=1;ear=1;clearTimeout(tm);tm=setTimeout(()=>{tq=1;shut=0},900)};
 box.addEventListener('click',e=>{if(e.target.closest('#rt [data-a=all],#rt [data-f],#rt [data-n],#rt [data-m]'))ear=.6});box.nudge=()=>{ear=.8;vq-=1.1}}
