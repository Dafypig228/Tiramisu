/* me/marmot.js */
// his settings, ready for the Settings page: how often he does small things and tricks (ms), and if he follows the mouse
const MARMOT={mood:'normal',look:true,pace:{sleepy:[[14000,26000],[150000,240000]],normal:[[5500,10500],[45000,70000]],restless:[[2200,5000],[16000,28000]]}};
function marmot(host=$('#bars'),id='mar'){const b=document.createElement('button');b.id=id;b.setAttribute('aria-label','Marmot lying on your stats. Press to poke him, drag to stretch him');
 b.innerHTML='<svg viewBox="8 86 406 216" aria-hidden="true" fill="none" stroke="var(--ln)" stroke-width="9.5" stroke-linecap="round" stroke-linejoin="round"></svg>';host.append(b);
 const svg=b.firstChild,mk=(d,f,w,face)=>{const e=document.createElementNS('http://www.w3.org/2000/svg','path');if(f)e.setAttribute('fill',f);if(w)e.setAttribute('stroke-width',w);svg.append(e);return{e,d,face}};
 const earL=mk('M110 132C92 118 96 94 116 94 130 94 136 106 134 118','var(--fur)'),earR=mk('M286 118C284 106 292 94 306 94 326 94 328 120 310 134','var(--fur)'),
 P=[mk('M210 96C150 96 112 120 100 164 92 196 60 206 34 226 8 248 20 296 62 296L210 296 358 296C400 296 412 248 386 226 360 206 328 196 320 164 308 120 270 96 210 96Z','var(--fur)'),mk('M60 295L60 280M84 295L84 280M336 295L336 280M360 295L360 280',0,7.5)],
 teeth=mk('M192 206L192 230C192 235 194 238 198 238L222 238C226 238 228 235 228 230L228 206M210 206L210 236','#fff',7.5,1),lip=mk('M170 198C184 212 200 210 210 198 220 210 236 212 250 198',0,0,1),nose=mk('M194 172C196 162 224 162 226 172 224 182 216 186 210 186 204 186 196 182 194 172Z','var(--ln)',0,1),
 yaw=mk('','#7A3B2E',7),eL=mk('',0,16),eR=mk('',0,16),bgL=mk('',0,5),bgR=mk('',0,5),bub=mk('','#D6EBF1',4.5),puff=mk('',0,6);svg.insertBefore(yaw.e,teeth.e);let worn=[];const dress=()=>{worn.forEach(p=>p.e.remove());worn=gear().map(g=>{const p=mk(g.d,g.f,g.w);if(g.s)p.e.setAttribute('stroke',g.s);if(g.ink)svg.insertBefore(p.e,bub.e);else svg.insertBefore(p.e,teeth.e);return p})};DRESS.push(()=>{dress();draw()});
 const s={sy:1,v:0,ln:0,w:0,x:0,vx:0,lx:0,ly:0},T={sy:1,ln:0,x:0,lx:0,ly:0},o={shut:0,late:0,jaw:0,nz:0,eL:0,eR:0,bub:0,puff:0,chew:0,sniff:0};
 const still=matchMedia('(prefers-reduced-motion:reduce)').matches,wait=t=>new Promise(f=>setTimeout(f,t)),R=(a,c)=>a+Math.random()*(c-a);
 let t=0,last=0,on=false,flat=0,run=0,drag=null,mx=0,my=0,seen=0,nap,over=false;
 // every point of him goes through this: squash, stretch, lean, wobble. his belly stays on the card
 let low=1;const mine=id=='mar2'||id=='mar3',D=(x,y)=>{const S=s.sy*low,h=(296-y)/200,k=1/Math.sqrt(Math.max(.3,S))-1,wx=1+k*(k>0?.36:.25+.7*Math.max(0,h));return[210+(x-210)*wx+s.x+s.ln*62*h*Math.abs(h)+Math.sin(t*5.2+h*3.2)*(Math.min(7,Math.abs(s.w)*3+Math.abs(s.v)*1.6))*h,296-(296-y)*S]};
 const N=n=>n.toFixed(1),put=(p,dx=0,dy=0,rot)=>p.e.setAttribute('d',p.d.replace(/(-?[\d.]+) (-?[\d.]+)/g,(_,x,y)=>{x=+x;y=+y;if(rot){const[c,q,a]=rot,u=x-c,v=y-q;x=c+u*Math.cos(a)-v*Math.sin(a);y=q+u*Math.sin(a)+v*Math.cos(a)}const r=D(x+dx,y+dy);return N(r[0])+' '+N(r[1])}));
 const eye=(p,x,shut)=>{const[a,c]=D(x+s.lx,164+s.ly);p.e.setAttribute('d',shut?`M${N(a-10)} ${N(c)}Q${N(a)} ${N(c+5)} ${N(a+10)} ${N(c)}`:`M${N(a)} ${N(c)}h.01`);const b=mine&&YD.bags&&!shut;if(b)p.e.setAttribute('d',`M${N(a-9)} ${N(c-2)}h18a9 9 0 0 1-18 0Z`);p.e.setAttribute('fill',b?'var(--ln)':'none');p.e.setAttribute('stroke-width',shut?7.5:b?5:mine&&YD.fresh?19:16);const g=p==eL?bgL:bgR;g.e.setAttribute('stroke-opacity','.5');g.e.setAttribute('d',mine&&YD.bags?`M${N(a-15)} ${N(c+15)}Q${N(a)} ${N(c+25)} ${N(a+15)} ${N(c+15)}`:'')};
 const draw=()=>{const y=o.yawn||0,m=D(210+s.lx,222+s.ly);yaw.e.setAttribute('d',y>.03?`M${N(m[0]-27*y)} ${N(m[1]+4)}a${N(26*y)} ${N(30*y)} 0 1 0 ${N(52*y)} 0a${N(26*y)} ${N(24*y)} 0 1 0 ${N(-52*y)} 0Z`:'');put(earL,0,0,[122,128,o.eL]);put(earR,0,0,[298,128,o.eR]);P.forEach(p=>put(p));worn.forEach(p=>put(p));const nx=s.lx*1.3+(o.sniff?Math.sin(t*34)*3.4:0),ch=o.chew?Math.sin(t*15):0;
  put(teeth,s.lx*1.2+ch*4,s.ly+o.jaw+Math.abs(ch)*5);put(lip,s.lx*1.2+ch*3,s.ly+o.jaw*.35);put(nose,nx,s.ly*1.2-(o.sniff?2:0));eye(eL,142,o.shut||o.late==1);eye(eR,278,o.shut||o.late==2);
  const n=D(228+s.lx*1.3,182+s.ly),q=o.bub;bub.e.setAttribute('d',q>1?`M${N(n[0])} ${N(n[1])}a${N(q)} ${N(q)} 0 1 1 ${N(q*.5)} ${N(q*.35)}Z`:'');
  const f=o.puff;puff.e.setAttribute('d',f>0?[-1,0,1].map(i=>{const m=D(210+i*34,236),z=(1-f)*46;return`M${N(m[0]+i*z*.7)} ${N(m[1]+8+z*.3)}l${N(i*13*f)} ${N(12*f)}`}).join(''):'')};
 const step=d=>{t+=d;const e=k=>1-Math.exp(-d*k),idle=still?0:1,br=flat?.012:.032;
  if(drag&&drag.on){s.v+=((drag.sy-s.sy)*420-s.v*26)*d;s.w+=((drag.ln-s.ln)*420-s.w*26)*d}
  else{s.v+=((T.sy+idle*br*Math.sin(t*1.35)-s.sy)*150-s.v*5.2)*d;s.w+=((T.ln+idle*(flat?0:.05)*Math.sin(t*.6)-s.ln)*105-s.w*4)*d}
  s.sy=Math.min(2.1,Math.max(.36,s.sy+s.v*d));s.ln=Math.min(2.2,Math.max(-2.2,s.ln+s.w*d));s.x+=(T.x-s.x)*e(9);
  const near=MARMOT.look&&(over||seen>t-6)&&!flat&&!nap;s.lx+=((T.lx||(near?mx*19:MARMOT.look&&!flat&&!nap&&!still?-7:0))-s.lx)*e(2.6);s.ly+=((T.ly||(near?my*10:MARMOT.look&&!flat&&!nap&&!still?12:0))-s.ly)*e(2.6);o.eL*=Math.exp(-d*7);o.eR*=Math.exp(-d*7);low+=((mine&&YD.flat?.66:1)-low)*e(3);o.yawn=(o.yawn||0)+((o.yn||0)-(o.yawn||0))*e(5);if(o.puff>0)o.puff=Math.max(0,o.puff-d*2.2)};
 const loop=n=>{if(!on)return;requestAnimationFrame(loop);let d=Math.min(.05,(n-last)/1000||0);last=n;for(;d>0;d-=.01)step(Math.min(d,.01));draw()};
 const clear=()=>{Object.assign(T,{sy:1,ln:0,lx:0,ly:0});o.shut=o.late=o.jaw=o.bub=o.chew=o.sniff=o.yn=0;nap=0};
 // the dumb things he does by himself. ok() is false as soon as you touch him
 const A={
  async yawn(ok){o.shut=1;o.yn=1;T.sy=1.14;o.jaw=5;await wait(1500);if(!ok())return;o.yn=0;o.jaw=0;T.sy=.96;await wait(500);if(!ok())return;o.shut=0},
  async look(ok){const d=Math.random()<.5?-1:1;T.lx=20*d;T.ln=.35*d;await wait(R(900,1500));if(!ok())return;if(Math.random()<.5){T.lx=-20*d;T.ln=-.35*d;await wait(1000)}},
  async ears(ok){for(let i=0;i<3&&ok();i++){o[Math.random()<.5?'eL':'eR']=.6;await wait(R(130,420))}},
  async chew(ok){o.chew=1;T.sy=1.03;await wait(R(1500,2400));if(!ok())return;o.chew=0;T.lx=12;await wait(700);if(!ok())return;T.lx=0;o.chew=1;await wait(900)},
  async sneeze(ok){o.sniff=1;await wait(500);for(const h of[1.08,1.18,1.3]){if(!ok())return;o.shut=1;T.sy=h;await wait(330)}if(!ok())return;await wait(550);if(!ok())return;o.sniff=0;T.sy=1;s.v=-11;if(id=='mar2')pileKick(1);o.puff=1;o.jaw=8;o.eL=-.8;o.eR=.8;await wait(260);o.jaw=0;await wait(350);if(!ok())return;o.shut=0;await wait(900)},
  async nap(ok){nap=1;for(const h of[.95,.88,.8]){if(!ok())return;o.shut=1;T.sy=h;T.ln+=.12;await wait(420);if(h>.85&&ok()){o.shut=0;await wait(200)}}o.shut=1;for(let i=0;i<3;i++)for(let k=0;k<44;k++){if(!ok())return;const u=Math.sin(k/44*Math.PI);o.bub=(12+i*7)*(.25+.75*u);T.sy=.76+.1*u;await wait(40)}if(!ok())return;o.bub=0;o.puff=.7;await wait(120);nap=0;T.sy=1;s.v=9;o.shut=0;T.ln=0;o.eL=.7;o.eR=-.7;await wait(900)},
  async scoot(ok){const to=T.x>10?-30:T.x<-10?30:Math.random()<.5?-30:30,d=Math.sign(to-T.x),n=Math.ceil(Math.abs(to-T.x)/12);for(let i=0;i<n&&ok();i++){T.sy=.86;T.ln=.35*d;await wait(210);if(!ok())return;T.x+=12*d;T.sy=1.1;T.ln=-.2*d;s.v+=1.5;await wait(230)}},
  async peek(ok){T.sy=1.5;T.lx=-14;await wait(700);if(!ok())return;T.lx=16;await wait(800);if(!ok())return;T.lx=0;await wait(300);if(!ok())return;T.sy=1;s.v=-7;o.shut=1;await wait(350);o.shut=0}};
 // left alone: something small every SMALL ms, a real trick every BIG ms
 const pace=i=>{const z=MARMOT.pace[id=='mar2'&&isNight()&&MARMOT.mood=='normal'?'sleepy':MARMOT.mood][i];return i&&id=='mar2'&&isNight()?z.map(v=>v/5):z};let big=performance.now()+R(25000,40000),minor=[],major=[];
 const blink=async ok=>{const l=Math.random()<.4;o.late=1;if(!l)o.shut=1;await wait(l?170:110);if(!ok())return;if(l){o.late=2;await wait(120);if(!ok())return}o.late=o.shut=0};
 const live=async(first=2500)=>{const me=++run,ok=()=>me==run;clear();if(still)return;await wait(first);
  while(ok()){if(document.hidden||!on||over){await wait(900);if(ok()&&over&&Math.random()<.25)await blink(ok);continue}
   if(performance.now()>big){big=performance.now()+R(...pace(1));if(!major.length)major=(id=='mar2'&&isNight()?['nap']:['sneeze','nap','scoot','peek']).sort(()=>Math.random()-.5);await A[major.pop()](ok)}
   else{if(!minor.length)minor=(mine&&YD.bags?['yawn','look','yawn','blink','ears']:mine&&YD.fresh?['look','ears','chew','ears','blink']:['look','chew','ears','blink','blink']).sort(()=>Math.random()-.5);const m=minor.pop();m=='blink'?await blink(ok):await A[m](ok)}
   if(!ok())return;clear();await wait(R(...pace(0)))}};
 // poke him: first he flops, after that anything
 const deck=['sneeze','peek','scoot','nap'];let bag=[],pokes=0;
 const trick=async()=>{if(!bag.length)bag=deck.slice().sort(()=>Math.random()-.5);const me=++run,ok=()=>me==run;clear();s.v-=3;await wait(420);if(!ok())return;await A[bag.pop()](ok);if(ok())live()};
 // poke: jiggles at once, then gives up. more pokes, flatter
 const poke=async x=>{const me=++run,ok=()=>me==run;clear();if(flat)T.sy=[1,.8,.62,.46][flat];s.v-=5;s.w+=x*7;o.eL=.6*x;o.eR=.6*x;if(!flat){await wait(480);if(!ok())return;o.shut=1;await wait(150)}if(!ok())return;flat=Math.min(3,flat+1);T.sy=[1,.8,.62,.46][flat];s.v-=4;o.shut=1;o.jaw=0;if(still){s.sy=T.sy;draw()}await wait(2300);if(!ok())return;o.shut=0;o.late=1;await wait(450);if(!ok())return;flat=0;live();if(still){s.sy=1;draw()}};
 b.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,on:false,sy:1,ln:0};b.setPointerCapture(e.pointerId)});
 b.addEventListener('pointermove',e=>{if(!drag||still)return;const u=b.getBoundingClientRect().width/406,dx=(e.clientX-drag.x)/u,dy=(drag.y-e.clientY)/u;if(!drag.on&&Math.hypot(dx,dy)>7){drag.on=true;run++;clear();flat=0;b.classList.add('grab')}drag.sy=Math.min(2,Math.max(.4,1+dy/170));drag.ln=Math.max(-2,Math.min(2,dx/75));T.ly=-6});
 const drop=()=>{if(!drag)return;const m=drag.on;drag=null;b.classList.remove('grab');if(m){b._d=1;setTimeout(()=>b._d=0,60);const wide=s.sy>1.35||Math.abs(s.ln)>.9;o.shut=wide?1:0;const me=++run;T.ly=0;setTimeout(()=>{if(me==run)live()},wide?900:300)}};
 b.addEventListener('pointerup',drop);b.addEventListener('pointercancel',drop);
 b.addEventListener('click',e=>{if(b._d)return;const r=b.getBoundingClientRect();const x=e.detail&&e.clientX<r.left+r.width/2?1:-1;if(flat||still||pokes++%2==0)poke(x);else trick()});
 b.addEventListener('pointerenter',()=>{over=true;});b.addEventListener('pointerleave',()=>{over=false});
 addEventListener('pointermove',e=>{const r=b.getBoundingClientRect();mx=Math.max(-1,Math.min(1,(e.clientX-r.left-r.width/2)/420));my=Math.max(-1,Math.min(1,(e.clientY-r.top-r.height/2)/300));seen=t});
 new IntersectionObserver(q=>{const v=q[0].isIntersecting;if(v&&!on){on=true;last=performance.now();if(!still)requestAnimationFrame(loop)}else if(!v)on=false}).observe(b);
 dress();draw();live();b.A=A;b.s=s;b.low=()=>low;b.go=n=>{const me=++run;clear();return A[n](()=>me==run)}}
