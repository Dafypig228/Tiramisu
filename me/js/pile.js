/* ---- Every question answered today is a sticker in his window. They pile up around him, he throws them when he sneezes, and they can be grabbed ---- */
const PILE={L:[],n:-1,on:false,c:null,g:null,w:0,h:0,grab:null,last:0,q:[],moved:0,seen:false};
function pileInit(){const c=document.createElement('canvas');c.id='pile';c.setAttribute('aria-hidden','true');WIN.querySelector('#mar2').after(c);PILE.c=c;PILE.g=c.getContext('2d');
 const at=e=>{const r=c.getBoundingClientRect();return[e.clientX-r.left,e.clientY-r.top]},hit=(x,y)=>PILE.L.findLast(b=>Math.hypot(b.x-x,b.y-y)<b.r+3);
 WIN.addEventListener('pointerdown',e=>{if(e.target.closest('p button'))return;const[x,y]=at(e),b=hit(x,y);if(!b)return;e.stopPropagation();e.preventDefault();PILE.grab={b,x,y,x0:x,y0:y,far:0};c.setPointerCapture(e.pointerId);PILE.L.splice(PILE.L.indexOf(b),1);PILE.L.push(b);if(!keep('grab')){keep('grab',1);const s=WIN.querySelector('#dq');s.textContent=s.textContent.replace('. Grab one','')}wake()},true);
 WIN.addEventListener('pointermove',e=>{const[x,y]=at(e),g=PILE.grab;if(g){g.far=Math.max(g.far,Math.hypot(x-g.x0,y-g.y0));g.x=x;g.y=y;e.stopPropagation()}else WIN.classList.toggle('hot',!!hit(x,y)&&!e.target.closest('p'))},true);
 const up=e=>{const g=PILE.grab;if(!g)return;PILE.grab=null;PILE.stop=performance.now();e.stopPropagation();if(e.type=='pointerup'&&g.far<5){const z=itemOf(g.b.e);openList(z.type,[z])}};WIN.addEventListener('pointerup',up,true);WIN.addEventListener('pointercancel',up,true);
 WIN.addEventListener('click',e=>{if(performance.now()-(PILE.stop||-9e9)<60){e.stopPropagation();e.preventDefault()}},true);
 new IntersectionObserver(z=>{PILE.on=z[0].isIntersecting;if(PILE.on)wake()},{threshold:.15}).observe(WIN);new ResizeObserver(()=>{size();wake()}).observe(c);
 function size(){const k=Math.min(2,devicePixelRatio||1),w=c.clientWidth,h=c.clientHeight;if(!w)return;const s=PILE.w?w/PILE.w:1;PILE.w=w;PILE.h=h;c.width=w*k;c.height=h*k;PILE.g.setTransform(k,0,0,k,0,0);for(const b of PILE.L){b.x*=s;b.px*=s;b.y=Math.min(b.y,h-b.r);b.py=b.y}rad()}}
// the more questions, the smaller each one, so a 200-question day still fits
function rad(){const n=PILE.L.length+PILE.q.length,r=Math.max(9,Math.min(23,Math.sqrt(PILE.w*PILE.h*.3/Math.max(1,n)/3.1416)));for(const b of[...PILE.L,...PILE.q])b.r=r}
function pileSync(){if(!PILE.c)pileInit();const T=E_.filter(e=>e.d==TD);if(T.length<PILE.n){PILE.L=[];PILE.q=[];PILE.n=0}
 const from=Math.max(0,PILE.n);T.slice(from).forEach((e,j)=>PILE.q.push({e,i:from+j,x:0,y:0,px:0,py:0,r:18,a:0,g:EX[e.x].ty[e.k]?.g||"?"}));PILE.n=T.length;rad();
 const s=WIN.querySelector('#dq');s.textContent=T.length?`${T.length} ${T.length==1?'question':'questions'} today`:'nothing solved today yet';wake()}
// his body as circles, bent the same way as he is
const BODY=[[210,186,92],[150,232,64],[270,232,64],[84,262,42],[336,262,42],[48,270,29],[372,270,29]],HATS={beanie:[210,78,70],sprout:[210,60,30],phones:[210,104,82],bow:[290,98,30],flower:[112,104,28]};
let pk=0;function wake(){if(!pk&&PILE.on){PILE.last=0;pk=requestAnimationFrame(pileRun)}}
function pileRun(n){pk=0;if(!PILE.on||!WIN.isConnected||!PILE.w)return;const dt=Math.min(.033,(n-(PILE.last||n-16))/1000);PILE.last=n;const{L,q,w,h}=PILE,m=WIN.querySelector('#mar2'),s={...m.s,sy:m.s.sy*m.low()},k=m.clientWidth/406,mx=m.offsetLeft-PILE.c.offsetLeft,my=m.offsetTop-PILE.c.offsetTop;
 if(calm&&q.length){while(q.length){const b=q.shift();b.x=b.px=20+(b.i*97)%(w-40);b.y=b.py=-40-(b.i%90)*20;L.push(b)}for(let i=0;i<900;i++)pileStep(.016)}
 else if(q.length&&n-(PILE.dr||0)>(q.length>20?26:140)){PILE.dr=n;const b=q.shift();b.x=w*(.08+.84*((b.i*.618)%1));b.y=-b.r;b.px=b.x-(((b.i*7)%5)-2)*.5;b.py=b.y-3;b.a=b.i;L.push(b)}
 PILE.B=[...BODY,...(HATS[DUDE.wear]?[HATS[DUDE.wear]]:[])].map(([x,y,r])=>{const u=(296-y)/200,wx=1+(1/Math.sqrt(Math.max(.3,s.sy))-1)*(.25+.7*Math.max(0,u))*(s.sy>1?.4:1);return[mx+(210+(x-210)*wx+s.x+s.ln*62*u*Math.abs(u)-8)*k,my+(296-(296-y)*s.sy-86)*k,r*k*(s.sy<1?1-(1-s.sy)*.45:1)]});
 const N=Math.max(1,Math.round(dt/.008));for(let i=0;i<N;i++)pileStep(dt/N);pileDraw();pk=requestAnimationFrame(pileRun)}
function pileStep(d){const{L,w,h,grab,B}=PILE,G=1500*d*d;for(const b of L){if(grab?.b==b){const X=Math.max(b.r,Math.min(w-b.r,grab.x)),Y=Math.max(b.r,Math.min(h-b.r,grab.y));b.px=b.x;b.py=b.y;b.x+=(X-b.x)*.35;b.y+=(Y-b.y)*.35;continue}
  let vx=(b.x-b.px)*.996,vy=(b.y-b.py)*.996;const v=Math.hypot(vx,vy),mv=1600*d;if(v>mv){vx*=mv/v;vy*=mv/v}else if(v<.018){vx*=.7;vy*=.7}b.px=b.x;b.py=b.y;b.x+=vx;b.y+=vy+G;b.a+=vx/b.r}
 // neighbours through a grid, so 200 of them stay cheap
 for(let it=0;it<2;it++){const c=2*(L[0]?.r||10),M=new Map();L.forEach((b,i)=>{const X=Math.floor(b.x/c),Y=Math.floor(b.y/c);for(let u=X-1;u<=X+1;u++)for(let v=Y-1;v<=Y+1;v++){const A=M.get(u*4096+v);if(A)for(const j of A){const o=L[j],dx=b.x-o.x,dy=b.y-o.y,l=Math.hypot(dx,dy)||.01,p=(b.r+o.r-l)/l*.5;if(p>0){const gb=grab?.b==b,go=grab?.b==o,f=gb||go?2:1;if(!gb){b.x+=dx*p*f;b.y+=dy*p*f}if(!go){o.x-=dx*p*f;o.y-=dy*p*f}}}}const K=X*4096+Y;M.has(K)?M.get(K).push(i):M.set(K,[i])});
  for(const b of L){for(const[x,y,r]of B||[]){const dx=b.x-x,dy=b.y-y,l=Math.hypot(dx,dy)||.01,p=b.r+r-l;if(p>0){b.x+=dx/l*p;b.y+=dy/l*p}}
   if(b.x<b.r){b.x=b.r;b.px=b.x+(b.x-b.px)*.3}else if(b.x>w-b.r){b.x=w-b.r;b.px=b.x+(b.x-b.px)*.3}if(b.y>h-b.r){b.y=h-b.r;b.px+=(b.x-b.px)*.12}else if(b.y<b.r&&b.py>b.r){b.y=b.r}}}}
function pileDraw(){const{g,L,w,h}=PILE;g.clearRect(0,0,w,h);g.textAlign='center';g.textBaseline='middle';g.lineJoin='round';for(const b of L){g.save();g.translate(b.x,b.y);g.rotate(Math.sin(b.a)*.5);g.beginPath();g.arc(0,0,b.r-1.2,0,7);g.fillStyle=b.e.ok?'#FFF9EE':'#F1A48F';g.fill();g.lineWidth=b.r>14?2.6:2;g.strokeStyle='#5B3A28';g.stroke();const t=b.g,f=b.r*(t.length<2?1.25:t.length<3?.95:t.length<4?.74:.6);g.fillStyle='#2A1A12';g.font=`600 ${f}px Fredoka,sans-serif`;g.fillText(t,0,b.r*.06);g.restore()}}
// a kick from below when he is poked or sneezes
function pileKick(f){for(const b of PILE.L){const m=PILE.w/2,dx=b.x-m,near=Math.max(0,1-Math.abs(dx)/(PILE.w*.5));b.py=b.y+(3+5*near)*f*(.6+.8*((b.i*.37)%1));b.px=b.x-dx/PILE.w*7*f}wake()}
