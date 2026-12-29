/* me/data.js — everything the page counts, built from what the site saved.
   The page never makes a number up: each one below comes from an entry of the log (src/you/log.js),
   from a saved board, or from the question bank. The site hands them over as `parent.tiraMe` (src/you/me.js). */
const BR=parent!==window&&parent.tiraMe;if(!BR)location.replace('../');
const LV=['Easy','Medium','Hard'],MO=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],WD=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
/* a day starts at 4 in the morning, so a late night stays one night */
const ROLL=4*36e5,utcDay=t=>{const z=new Date(t-ROLL);return Date.UTC(z.getFullYear(),z.getMonth(),z.getDate())},LOG=BR.log;
const D0=LOG.length?utcDay(LOG[0].t):utcDay(Date.now()),TD=Math.max(0,Math.round((utcDay(Date.now())-D0)/864e5)),dayIx=t=>Math.round((utcDay(t)-D0)/864e5);
const dt=d=>new Date(D0+d*864e5),dl=d=>dt(d).getUTCDate()+' '+MO[dt(d).getUTCMonth()];
/* ---- themes: name on the page, sign, group. A theme that is not here still works, with its first letters as the sign ---- */
const SATT={'Linear Eq. (1 var)':['Linear equations, 1 variable','x=','a'],'Linear Eq. (2 var)':['Linear equations, 2 variables','x, y','a'],'Linear Functions':['Linear functions','kx+b','a'],'Linear Inequalities':['Linear inequalities','<','a'],'Linear Systems':['Linear systems','{ }','a'],
 'Equivalent Expressions':['Equivalent expressions','≡','v'],'Nonlinear Eq. & Systems':['Nonlinear equations','x²','v'],'Nonlinear Functions':['Nonlinear functions','∪','v'],Percentages:['Percentages','%','d'],'Ratios & Rates':['Ratios and rates','a:b','d'],'Ratios, Rates & Units':['Ratios and rates','a:b','d'],
 Probability:['Probability','½','d'],'One-Variable Data':['One-variable data','x̄','d'],'Two-Variable Data':['Two-variable data','⋰','d'],'Sample Inference':['Sample inference','n','d'],'Statistical Claims':['Statistical claims','∴','d'],
 'Area & Volume':['Area and volume','m³','g'],'Lines, Angles & Triangles':['Lines, angles and triangles','∠','g'],'Right Triangles & Trig':['Right triangles and trig','sin','g'],Circles:['Circles','○','g']};
const CTS={assumption:'if',matching:'≈',flaw:'≠',strengthen:'+',weaken:'−',drawing:'→',conclusion:'∴',principle:'§',explanation:'?!'},cap1=s=>s[0].toUpperCase()+s.slice(1).replace(/[_-]/g,' ');
const EX={NUET:{sec:{m:'Math',c:'Critical thinking',p:'Problem solving'},ty:{}},SAT:{lv:1,sec:{a:'Algebra',v:'Advanced math',d:'Data',g:'Geometry'},ty:{}}};
const xOf=q=>q.exam=='nuet'||q.photo?'NUET':'SAT';
function themeOf(x,topic,ct){if(x=='SAT'){const z=SATT[topic]||[topic||'Other',(topic||'?').slice(0,2),'a'];return z}
 const t=String(topic||'').replace(/^NUET · /,'');if(/critical/i.test(t)){const k=ct?cap1(String(ct)):'Critical thinking',g=Object.keys(CTS).find(z=>k.toLowerCase().includes(z));return[k,g?CTS[g]:'∴','c']}return/problem/i.test(t)?['Problem solving','km/h','p']:['Math','x²','m']}
const addTy=(x,z)=>EX[x].ty[z[0]]||(EX[x].ty[z[0]]={g:z[1],s:z[2],all:0,open:0});
/* ---- questions ---- */
// the text of a question in one line, for lists
const unTex=s=>s.replace(/\\(?:d|t)?frac\{([^{}]*)\}\{([^{}]*)\}/g,'$1/$2').replace(/\\sqrt\{([^{}]*)\}/g,'√$1').replace(/\^\{?2\}?/g,'²').replace(/\^\{?3\}?/g,'³').replace(/\^\{([^{}]*)\}/g,'^$1').replace(/\\(?:times|cdot)/g,'·').replace(/\\pi/g,'π').replace(/\\leq?\b/g,'≤').replace(/\\geq?\b/g,'≥').replace(/\\circ/g,'°').replace(/\\(?:left|right|text|mathrm|,|;|!|quad)/g,'').replace(/\\%/g,'%').replace(/\\[a-z]+/gi,'').replace(/[{}$\\]/g,'');
const DIVX=document.createElement('div'),plainQ=h=>{const s=String(h||'').replace(/<(?:br|\/p|\/div|\/td|\/tr)[^>]*>/gi,' ');const doc=new DOMParser().parseFromString(s,'text/html');for(const e of doc.querySelectorAll('svg,table,style,script'))e.remove();return unTex(doc.body.textContent).replace(/\s+/g,' ').trim()};
// the same line with the small formula pictures of the Bluebook questions left in, and pictures found from this folder
const upSrc=h=>String(h||'').replace(/(src=["'])(?=data\/)/g,'$1../'),lineH=h=>{const doc=new DOMParser().parseFromString(upSrc(h),'text/html'),E1=s=>s.replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));let o='';const go=n=>{for(const c of n.childNodes){if(c.nodeType==3)o+=E1(unTex(c.data)).replace(/\s+/g,' ');else if(c.nodeType==1){if(/^(svg|table|style|script)$/i.test(c.tagName)||c.classList.contains('cb-fig'))continue;if(c.tagName=='IMG'){if(c.classList.contains('cb-m')&&/^\.\.\/data\/img_cb\/[\w.]+$/.test(c.getAttribute('src')))o+=`<img class="cb-m" src="${c.getAttribute('src')}" style="height:${parseFloat(c.style.height)||1}em;vertical-align:${parseFloat(c.style.verticalAlign)||0}em" alt="">`;continue}go(c);if(/^(p|div|br|li)$/i.test(c.tagName))o+=' '}}};go(doc.body);return o.trim()};
const QB=new Map(),ITEM=new Map();
for(const q of BR.questions){if(QB.has(q.id)||q.id=='empty')continue;const x=xOf(q),z=themeOf(x,q.topic,q.ctype);addTy(x,z).all++;QB.set(q.id,{q,x,k:z[0]})}
function itemOfId(id,e){let it=ITEM.get(id);if(it)return it;const b=QB.get(id),x=b?b.x:e?.data?.ex=='sat'?'SAT':'NUET',k=b?b.k:(z=>(addTy(x,z),z[0]))(themeOf(x,e?.data?.k)),q=b?.q;
 const keys=q&&q.type=='mcq'?Object.keys(q.choices||{}):[],lv=x=='SAT'?['easy','medium','hard'].indexOf(String(q?.difficulty||e?.data?.df||'').toLowerCase()):-1;
 it={id,x,type:k,th:null,lv:lv<0?null:lv,q,gone:!q,keys,tr:[],done:false,due:false,get line(){return this._l??=(q?lineH(q.prompt):'')||E(this.text)},get text(){return this._t??=(q?plainQ(q.prompt):'')||(q?String(q.num||'').replace('#','Question '):'A question that is no longer in the bank')}};ITEM.set(id,it);return it}
/* ---- answers. One entry = one visit to a question: what the first check said, and all the time it took.
   {x exam, d day, k theme, lv difficulty, ok, t seconds, re solved again, q the question, p part of the day, ink, sw changed answer, bw right → wrong in Blind Review, own theme picked by himself, w friends in the room} ---- */
const perOf=h=>h<5||h>=22?3:h<12?0:h<17?1:2,E_=[],IT=[],EXTRA={},DR=[],BOARDS=BR.boards;
(()=>{const open=new Map(),bump=(k,s)=>EXTRA[k]=(EXTRA[k]||0)+s;
 for(const l of LOG){const d=dayIx(l.t),a=l.data||{},s=Math.max(0,(a.ms||0)/1000);
  if(l.verb=='drill.answer'){bump('NUET'+d,Math.min(60,s));if(!a.help)DR.push({d,k:a.skill,s:Math.min(60,s),ok:l.result=='correct',lvl:a.lvl??0,q:a.q,key:l.object});continue}
  if(l.verb=='q.open'){bump((a.ex=='sat'?'SAT':'NUET')+d,s);continue}
  if(l.verb!='q.pick')continue;
  const id=l.object,last=open.get(id);
  // another go on the same visit: only its time counts, the first check is what he knew
  if(a.n>1&&last&&last.at==l.attempt){last.e.t=Math.max(last.e.t,s);last.tr.t=last.e.t;last.tr.later=l.result=='correct'?a.pick:null;continue}
  const q=itemOfId(id,l),ok=l.result=='correct',re=l.attempt>1?1:0,tr={d,ok,t:s,p:l.result=='skipped'?null:a.pick};
  const e={x:q.x,d,k:q.type,th:null,lv:q.lv,ok,t:s,q,at:l.t,p:perOf(new Date(l.t).getHours()),ink:a.ink!=null?!!a.ink:BOARDS.has(id)};if(re)e.re=1;if(a.with)e.w=a.with;if(a.own)e.own=1;if(l.set)e.set=l.set;
  if(a.seq?.length>1){const f=q.q&&String(a.seq[0])==String(q.q.answer);e.sw=ok?f?null:'wr':f?'rw':'ww'}
  if(a.br){if(ok){if(!a.br.ok)e.bw=true}else q.br=a.br.ok?0:1}
  q.tr.push(tr);E_.push(e);open.set(id,{e,tr,at:l.attempt})}
 for(const q of ITEM.values()){if(!q.tr.length)continue;const z=q.tr.at(-1);q.done=z.ok;if(q.tr.some(t=>!t.ok))IT.push(q);q.due=!q.done&&!q.gone&&TD-z.d>=(q.tr.filter(t=>!t.ok).length>1?2:4)}
 // questions ever opened: solved here, or known to the site from before the log
 const seen=new Set([...ITEM.keys(),...Object.keys(BR.progress).filter(id=>{const p=BR.progress[id];return p&&(p.solved||p.wrong||p.wrongCount)})]);for(const id of seen){const b=QB.get(id);if(b)EX[b.x].ty[b.k].open++}})();
const lastOf=q=>q.tr[q.tr.length-1],misses=q=>q.tr.filter(t=>!t.ok).length,itemOf=e=>e.q,firsts=()=>E_.filter(e=>!e.re);
/* ---- drills: goals and steps are the drills' own ---- */
const DRILL={SKILLS:BR.skills},SK=Object.fromEntries(['Arithmetic','Surds','Fractions','Percent','Powers','Standard form','Units','Ratio','Equations','Expanding','Factoring','Simultaneous','Sequences','Angles','Pythagoras','Area and volume','Trig','Probability'].filter(k=>BR.skills[k]).map(k=>[k,BR.skills[k].target]));
for(let i=DR.length;i--;)if(!SK[DR[i].k])DR.splice(i,1);
/* ---- friends he solved with, by name, most questions first ---- */
const MATES=(()=>{const m={};for(const e of E_)for(const n of e.w||[])m[n]=(m[n]||0)+1;return Object.entries(m).sort((a,b)=>b[1]-a[1])})();
/* ---- what he set on this page: kept with his account, not only on this device ---- */
const keep=(k,v)=>v===undefined?BR.prefs[k]??null:BR.save(k,v);
/* ---- mocks: the site has none yet, so the list is empty and the page says so ---- */
const PT4=4,XD={day:keep('day')||Date.UTC(2027,1,7),target:keep('target')||220},MOCKS=[],pts=p=>p.right*PT4,tot=m=>0,daysTo=()=>Math.round((XD.day-(D0+TD*864e5))/864e5);
