/* ---- Things about you: found in your own answers, one goes on the front of the passport ---- */
const meD=()=>({fur:DUDE.fur,wear:DUDE.wear,draw:DUDE.draw}),TH_=k=>k.length>17?k.split(/ and |,/)[0]:k;
let FC=null;function FACTS(){const key=E_.length+'/'+okn(E_);if(FC?.key==key)return FC.l;const l=[],add=(k,t,s,ex={})=>l.push({k,t,s,...ex}),F=firsts(),n3=E_.filter(e=>e.p==3);
 if(n3.length>=50)add('night','Night Owl',`${n3.length} questions after 22:00`,{e:n3});
 const st=E_.reduce((a,e)=>e.t>(a?.t||0)?e:a,null);if(st?.t>150)add('stare','Buffering',`${mm(st.t)} on one question`,{e:[st]});
 const du=IT.reduce((a,q)=>misses(q)>(a?misses(a):2)?q:a,null);if(du){const m=misses(du);add('duel','Skill Issue',lastOf(du).ok?`wrong ${m} times, then right`:`same question, wrong ${m} times`,{q:[du],n:m})}
 const sw=F.filter(e=>e.bw);if(sw.length>5)add('swap','Trust Issues',`${sw.length} right changed to wrong`,{e:sw});
 const by={};for(const e of E_)by[e.d]=(by[e.d]||0)+1;const rd=Object.keys(by).sort((a,b)=>by[b]-by[a])[0];if(by[rd]>60)add('rec','Touch Grass',`${by[rd]} questions on ${dl(+rd)}`,{e:E_.filter(e=>e.d==rd)});
 const fa=F.filter(e=>e.ok&&e.t>4).sort((a,b)=>a.t-b.t)[0];if(fa&&fa.t<45)add('fast','Speedrun',`right in ${Math.round(fa.t)} seconds`,{e:[fa]});
 const tm={};for(const e of E_)if(e.x==exam)tm[e.k]=(tm[e.k]||0)+e.t;const wk=Object.keys(tm).sort((a,b)=>tm[b]-tm[a])[0];if(tm[wk]>7200)add('wed',`${TH_(wk)} Main`,`${Math.round(tm[wk]/3600)} hours of ${TH_(wk)}`,{g:EX[exam].ty[wk].g,e:E_.filter(e=>e.x==exam&&e.k==wk)});
 const pk=[0,0,0,0];let pn=0;for(const q of IT)for(const t of q.tr)if(!t.ok&&t.p>=0&&t.p<4){pk[t.p]++;pn++}const pb=pk.indexOf(Math.max(...pk));if(pn>80&&pk[pb]/pn>.255)add('opt',`When in Doubt, ${'ABCD'[pb]}`,`${Math.round(100*pk[pb]/pn)}% of wrong picks`,{L:'ABCD'[pb]});
 if(MATES[0]?.[1]>9)add('duo','Duo Queue',`${MATES[0][1]} questions with ${MATES[0][0]}`,{w:MATES[0][0]});FC={key,l};return l}
/* the back: plain rows, up to five */
const ROWS=()=>{const H=sum(E_,e=>e.t)+sum(Object.values(EXTRA),v=>v),I=inkM(),by={};for(const e of E_)by[e.d]=(by[e.d]||0)+1;const D=Math.max(0,...Object.values(by)),th={};for(const e of firsts())if(e.x==exam&&e.d>TD-28&&(exam!='NUET'||EX[exam].ty[e.k].s=='m')){const z=th[e.k]=th[e.k]||[0,0];z[0]++;z[1]+=e.ok}const T=Object.keys(th).filter(k=>th[k][0]>=20).sort((a,b)=>th[b][1]/th[b][0]-th[a][1]/th[a][0])[0],B=Math.max(0,...MOCKS.map(m=>okn(m.l)*PT4)),fr=MATES.slice(0,2).map(z=>z[0]).join(', ');
 return[['n','Solved',String(E_.length)],['h','Time',`${Math.round(H/3600)} h`],B&&['m','Best mock',`${B} / 240`],T&&['t','Best theme',T],['d','Most in a day',String(D)],['i','Ink',I.m<1000?`${Math.round(I.m)} m`:`${(I.m/1000).toFixed(2)} km`],['s','Since',dl(Math.min(...E_.map(e=>e.d)))],fr&&['f','Solves with',fr]].filter(Boolean)};
