/* me/art.js */
const SCENE=(()=>{const cl=(x,y,s)=>`<g transform="translate(${x} ${y}) scale(${s})"><path d="M8 60C-8 40 18 22 38 30 44 4 88 2 98 26 118 10 148 24 142 44 164 44 164 64 146 64L22 64C16 64 11 63 8 60Z" fill="#FFF6E2" stroke="#D9AF74" stroke-width="2.5"/></g>`,
 gr=(x,y)=>`<path d="M${x} ${y}q-3-12-9-16M${x} ${y}q0-14 1-20M${x} ${y}q4-11 10-14" stroke="#A9764A" stroke-width="3" fill="none" stroke-linecap="round"/>`,
 fl=(x,y,c)=>`<g transform="translate(${x} ${y})" stroke="#7A4B32" stroke-width="2"><circle cx="0" cy="-6" r="5" fill="${c}"/><circle cx="6" cy="-1" r="5" fill="${c}"/><circle cx="3" cy="6" r="5" fill="${c}"/><circle cx="-4" cy="6" r="5" fill="${c}"/><circle cx="-6" cy="-1" r="5" fill="${c}"/><circle r="4" fill="#E9A23C"/></g>`;
 return `<defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F9D78F"/><stop offset=".7" stop-color="#FFF0CE"/></linearGradient></defs><rect width="1280" height="720" fill="url(#sk)"/>
 <circle cx="1130" cy="150" r="62" fill="#FFF3D3" stroke="#E3B468" stroke-width="2.5"/>${cl(700,70,.95)}${cl(1040,196,.75)}${cl(1150,40,.6)}
 <path d="M520 470L640 352l52 42 92-108 78 86 46-38 94 104 74-66 92 82 112-60v420H520Z" fill="#F2CE93" stroke="#B98652" stroke-width="2.5" stroke-linejoin="round"/>
 <path d="M784 286l-34 40 22-6 12 14 14-16 24 8ZM640 352l-28 28 20-5 10 12 12-13 16 6Z" fill="#FFF6E2" stroke="#B98652" stroke-width="2.5" stroke-linejoin="round"/>
 <path d="M480 520C640 440 800 470 930 500S1180 520 1300 470V730H480Z" fill="#E6B878" stroke="#8A5A38" stroke-width="2.5"/>
 <path d="M480 600C660 540 860 560 1010 580S1220 590 1300 560V730H480Z" fill="#D69F63" stroke="#7A4B32" stroke-width="2.5"/>
 ${gr(690,530)}${gr(1210,540)}${gr(760,600)}${gr(1190,620)}${fl(720,560,'#FFF6E2')}${fl(1236,585,'#FFF6E2')}${fl(1160,545,'#F6B9A0')}${fl(660,610,'#F6B9A0')}`})();
