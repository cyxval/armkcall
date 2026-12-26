`Далее|Next|Առաջ
Ваш пол|Your sex|Ձեր սեռը
О вас|About you|Ձեր մասին
Ваша активность|Your activity|Ձեր ակտիվությունը
Ваша цель|Your goal|Ձեր նպատակը
Перенести мои данные|Move my data|Փոխանցել իմ տվյալները
Скопировать код|Copy code|Պատճենել կոդը
Код скопирован|Code copied|Կոդը պատճենվեց
Вставьте код сюда|Paste the code here|Տեղադրեք կոդն այստեղ
Загрузить данные|Load data|Բեռնել տվյալները
Код повреждён или неполный|The code is damaged or incomplete|Կոդը վնասված է կամ թերի
Текущие данные будут заменены. Продолжить?|Current data will be replaced. Continue?|Ներկա տվյալները կփոխարինվեն։ Շարունակե՞լ`.split('\n').forEach(l=>{const a=l.split('|');D[a[0]]=a});
async function pipe(bytes,T){return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new T('gzip'))).arrayBuffer())}
async function packData(o){const json=JSON.stringify(o,(k,v)=>k=='img'||k=='key'?undefined:v);const b=await pipe(new TextEncoder().encode(json),CompressionStream);let s='';b.forEach(x=>s+=String.fromCharCode(x));return'ARMK1:'+btoa(s)}
async function unpackData(code){const c=code.replace(/\s/g,'');if(!c.startsWith('ARMK1:'))throw 0;const b=Uint8Array.from(atob(c.slice(6)),x=>x.charCodeAt(0));
 const d=JSON.parse(new TextDecoder().decode(await pipe(b,DecompressionStream)),(k,v)=>k=='img'||k=='key'?undefined:typeof v=='string'?v.replace(/</g,''):v);if(!d||!d.log||!d.w)throw 0;return d}
async function transfer(){sub(`<h1>Перенести мои данные</h1><div class="card"><textarea id="out" rows="4" readonly></textarea><button onclick="copyCode()">Скопировать код</button></div><div class="card"><textarea id="in" rows="4" placeholder="Вставьте код сюда"></textarea><button onclick="loadCode()">Загрузить данные</button></div>`);
 if(S.goal)$('out').value=await packData(S)}
function copyCode(){const t=$('out');if(!t.value)return;t.select();t.setSelectionRange(0,t.value.length);document.execCommand('copy');alert('Код скопирован')}
async function loadCode(){let d;try{d=await unpackData($('in').value)}catch(e){return alert('Код повреждён или неполный')}
 if(S.goal&&!confirm(tr('Текущие данные будут заменены. Продолжить?')))return;localStorage.armk=JSON.stringify(d);location.reload()}
let step=0;
function wizard(){const next=(label='Далее',fn='toStep(1)')=>`<button onclick="${fn}">${label}</button>${step?'<button class="alt" onclick="toStep(-1)">Назад</button>':''}`;
 const pages=[`<h1>armkcall</h1><small>Язык</small>${['Русский','English','Հայերեն'].map((n,i)=>`<button class="${i==(S.lang||0)?'':'alt'}" onclick="S.lang=${i};save();wizard()">${n}</button>`).join('')}<br>${next()}<button class="alt" onclick="transfer()">Перенести мои данные</button>`,
 `<h1>Ваш пол</h1><select id="sx"><option value="m">Мужчина</option><option value="f">Женщина</option></select>${next()}`,
 `<h1>О вас</h1>${inp('a','Возраст')}${inp('h','Рост, см')}${inp('wt','Вес, кг')}${next('Далее','checkBody()')}`,
 `<h1>Ваша активность</h1><select id="act"><option value="1.2">Сидячий образ жизни</option><option value="1.375">Тренировки 1–3 раза в неделю</option><option value="1.55">3–5 раз в неделю</option><option value="1.725">6–7 раз в неделю</option></select>${next()}`,
 `<h1>Ваша цель</h1><select id="gl"><option value="0.85">Снизить вес</option><option value="1" selected>Держать вес</option><option value="1.1">Набрать вес</option></select><small>Расчёт приблизительный. При беременности, кормлении или болезнях норму задаёт врач.</small>${next('Рассчитать','calc()')}`];
 $('app').innerHTML=pages.map((p,i)=>`<div class="wz" style="display:${i==step?'block':'none'}"><div class="bar"><i style="width:${(i+1)*20}%;background:#2f9e56"></i></div>${p}</div>`).join('')}
function toStep(n){step+=n;document.querySelectorAll('.wz').forEach((e,i)=>e.style.display=i==step?'block':'none');scrollTo(0,0)}
function checkBody(){const a=+$('a').value,h=+$('h').value,w=+$('wt').value;if(a<10||a>100||h<120||h>230||w<30||w>300)return alert('Проверьте возраст, рост и вес');toStep(1)}
const WR=window.render;window.render=()=>!S.goal&&tab!='g'?wizard():WR();
const WS=window.setup;window.setup=()=>{WS();$('app').insertAdjacentHTML('beforeend','<button class="alt" onclick="transfer()">Перенести мои данные</button>')};
render();
