/* me/view.js — looking at questions, and the way back to the board. Nothing is solved on this page: solving happens on his board, with his ink */
let dc=null;const tried=new Set(),back=q=>`in ${misses(q)>1?2:4} days`;
const five=L=>{const got=[],ty={};for(let c=1;got.length<5&&c<6;c++)for(const q of L){if(got.length>4)break;if(got.includes(q)||(ty[q.type]||0)>=c)continue;ty[q.type]=(ty[q.type]||0)+1;got.push(q)}return got},mixQ=L=>L.map(z=>[Math.random(),z]).sort((a,b)=>a[0]-b[0]).map(z=>z[1]);
// a set of up to five on the board. The board refuses while another set is open
function toBoard(ids){const r=ids.length>1?BR.set(ids):ids.length?BR.open(ids[0]):'none';if(r=='busy')say('A set is open on your board','Finish it or leave it first, then start this one.');else if(r=='none')say('Nothing left here','Every question of this kind has been opened.')}
function say(a,b){dd.innerHTML=`<div class="slab dq"><button class="btn" id="dx" aria-label="Close">${AR.x}</button><p class="dqr">${E(a)}</p><p class="dqm">${E(b)}</p></div>`;if(!dd.open)dd.showModal()}
// f picks themes for new questions ({k, s} of the bank), or gives the list to solve again
function openSet(title,f,isNew){if(isNew){const L=[];for(const[id,b]of QB)if(b.x==exam&&!ITEM.get(id)?.tr.length&&!(p=>p&&(p.solved||p.wrong||p.wrongCount))(BR.progress[id])&&(!f||f({k:b.k})))L.push({id,type:b.k});toBoard(five(mixQ(L)).map(q=>q.id));return}
 const L=f().filter(q=>!q.gone);toBoard(five(L).map(q=>q.id))}
function openList(title,list){dc={title,list:[...new Set(list)],i:0,see:new Set()};if(!$('#dlg').open)$('#dlg').showModal();card();$('#df').scrollTop=0}
const inkOf=(q,h,w)=>{const S=BOARDS.get(q.id);return S?inkSvg(S.map(s=>s.p),h,w):''};
function card(){const c=dc,box=$('#df'),n=c.list.length,X0=`<button class="btn" id="x" aria-label="Close">${AR.x}</button>`;if(!n){box.innerHTML=X0+'<div style="margin:auto"><p style="font-size:25px;font-weight:600">Nothing here</p></div>';return}
 const q=c.list[c.i=((c.i%n)+n)%n],s=q.q,open=q.done||c.see.has(q.id),ans=s?String(s.answer??''):'',bad=new Set(q.tr.filter(t=>!t.ok&&t.p).map(t=>String(t.p))),ink=inkOf(q,190,420),again=c.list.filter(z=>!z.done&&!z.gone).length,long=s&&q.keys.some(k=>plainQ(s.choices[k]).length>30);
 box.innerHTML=X0+`<div class="fh" style="padding-right:50px;min-height:34px;align-items:center"><span><b>${E(c.title)}</b></span><span>${n>1?`${c.i+1} of ${n}`:''}</span></div>
 <div class="qt qh2">${s?upSrc((s.prompt||'')+(s.diagramHtml?`<div class="dgm">${s.diagramHtml}</div>`:'')):E(q.text)}</div>
 ${s&&q.keys.length?`<div class="opts shut ${long?'long':''}">${q.keys.map(k=>`<span class="opt ${open&&k==ans?'good':bad.has(k)?'bad':''}"><b>${k}</b><span>${upSrc(s.choices[k])}</span></span>`).join('')}</div>`:s&&open?`<p class="qa">Answer: ${E(ans)}</p>`:''}
 <div class="ft ${ink?'two':''}">${ink?`<div class="now">${ink}<p>your board</p></div>`:''}<div class="fx">${q.tr.slice(-5).map(t=>`<p><b>${dl(t.d)}</b> ${t.ok?'right':t.p?`picked ${E(t.p)}`:'left empty'}, ${mm(t.t)}</p>`).join('')}</div></div>
 <div class="ff">${n>1?`<button class="btn ar" data-a="p" aria-label="Previous">${AR.l}</button><button class="btn ar" data-a="n" aria-label="Next">${AR.r}</button>`:''}<span class="sp"></span>${open||!s||!ans?'':'<button class="btn" data-a="see">Show answer</button>'}${again>1?`<button class="btn" data-a="set">Solve ${Math.min(5,again)} again</button>`:''}${s?'<button class="btn y" data-a="go">Open on the board</button>':''}</div>`;
 BR.math(box.querySelector('.qt'));const o=box.querySelector('.opts');if(o)BR.math(o)}
const refresh=()=>{hero();stats();mocks();drillsPart();navNow();if(PG=='me')self()},go=x=>{exam=x;Object.assign(PD,{sec:'',k:null,f:null,all:false});refresh()};
$('#tabs').onclick=e=>{const b=e.target.closest('[data-e]');if(b){go(b.dataset.e);document.querySelector(`[data-e="${exam}"]`).focus()}};
$('#big').onclick=e=>{if(e.target.closest('button')){put({n:1,end:TD,sec:'',k:null});toDg()}};
$('#types').onclick=e=>{const b=e.target.closest('[data-t]');if(b){put({n:30,end:TD,sec:'',k:b.dataset.t});toDg()}};
$('#bars').onclick=e=>{const b=e.target.closest('[data-b]');if(!b)return;const k=b.dataset.b;put(k=='time'?{n:30,end:TD,sec:'',k:null,f:['s',2]}:{n:30,end:TD,sec:k,k:null});toDg()};
$('#days').onclick=e=>{const b=e.target.closest('[data-d]');if(b&&+b.dataset.d>=0){put({n:1,end:+b.dataset.d,sec:'',k:null});toDg()}};
$('#go').onclick=e=>{const z=e.target.closest('[data-z]')?.dataset.z;if(z){const m=moved();z=='fix'?openList('Fixed',m.fix):z=='bad'?openList('New errors',m.bad):(DS.k=z,drillsPart(),goTo('dr'));return}const b=e.target.closest('[data-g]');if(!b)return;b.dataset.g=='new'?openSet('New questions',null,true):openSet('Due today',due)};
$('#df').onclick=e=>{const b=e.target.closest('button');if(!b||!dc)return;const a=b.dataset.a,q=dc.list[dc.i];if(b.id=='x')$('#dlg').close();else if(a=='p'||a=='n'){dc.i+=a=='n'?1:-1;card();$(`#df [data-a=${a}]`)?.focus({preventScroll:true})}else if(a=='see'){dc.see.add(q.id);card()}else if(a=='go')toBoard([q.id]);else if(a=='set')toBoard(five(dc.list.filter(z=>!z.done&&!z.gone)).map(z=>z.id))};
$('#dlg').onclick=e=>{if(e.target==$('#dlg'))$('#dlg').close()};$('#dlg').onclose=()=>{dc=null};
addEventListener('keydown',e=>{if(e.target.matches('input'))return;if(dc){const p=e.key=='ArrowRight'?'n':e.key=='ArrowLeft'?'p':0;if(p)$(`#df [data-a=${p}]`)?.click();return}
 if(e.key=='Escape'&&!dd.open){BR.close();return}if(PG!='me'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&(e.key=='ArrowRight'||e.key=='ArrowLeft')){const L=['NUET','SAT','ЕНТ','CSCA'];go(L[(L.indexOf(exam)+(e.key=='ArrowRight'?1:3))%4])}});
