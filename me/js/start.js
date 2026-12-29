/* me/start.js */
function fit(){const v=innerWidth,H=$('#hero').clientHeight,st=$('#stage');if(v<900)return;const s=Math.min(v/1280,H/720),W=v/s,h=H/s;st.style.cssText=`width:${W}px;height:${h}px;transform:scale(${s})`;
 const e=$('#edge'),x0=735,x=y=>x0-150*y/h,P=(d,a)=>{let p=`M0 0L${x(0)+d} 0`;for(let y=0;y<=h+30;y+=30)p+=`L${(x(y)+d+a*Math.sin(y*.031+d)+a*.6*Math.sin(y*.083)).toFixed(1)} ${y}`;return p+`L0 ${h+30}Z`};
 e.setAttribute('viewBox',`0 0 900 ${h}`);e.innerHTML=`<path d="${P(42,3)}" fill="#E9B977" stroke="#5B3A28" stroke-width="2.5"/><path d="${P(20,3)}" fill="#FFF4E0" stroke="#5B3A28" stroke-width="2.5"/><path d="${P(0,2)}" fill="#3A2317" stroke="#1F120B" stroke-width="2.5"/>`}
/* everything is loaded: draw the page */
$('#scene').innerHTML=SCENE;hero();marmot();fit();stats();longMarmot();mocks();drillsPart();navNow();page(keep('pg')||'me');
let rz;addEventListener('resize',()=>{fit();clearTimeout(rz);rz=setTimeout(()=>dc&&card(),120)});BR.ready();
