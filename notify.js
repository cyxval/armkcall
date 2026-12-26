// Уведомления и вода (только iPhone / браузер)
if(window.armkWebNotifications){
`Уведомления|Notifications|Ծանուցումներ
Включить уведомления|Turn on notifications|Միացնել ծանուցումները
Выключить|Turn off|Անջատել
Проверить|Send a test|Ստուգել
Напоминать о еде|Meal reminders|Սննդի հիշեցումներ
Напоминать о воде|Water reminders|Ջրի հիշեցումներ
Напоминать о тренировке|Workout reminder|Մարզման հիշեցում
Умный режим: не напоминать, если уже записано|Smart: skip if already logged|Խելացի՝ չհիշեցնել, եթե արդեն գրված է
Каждые (часов)|Every (hours)|Ամեն (ժամ)
С|From|Սկսած
До|To|Մինչև
Вода за день, мл|Daily water, ml|Օրվա ջուրը, մլ
Вода|Water|Ջուր
Дни тренировок выбираются в разделе «Тренировки».|Pick workout days in Workouts.|Մարզման օրերն ընտրեք «Մարզումներ» բաժնում։
Сервер уведомлений ещё не подключён|The notification server is not connected yet|Ծանուցումների սերվերը դեռ միացված չէ
Готово|Done|Պատրաստ է`.split('\n').forEach(l=>{const a=l.split('|');D[a[0]]=a});
const P=()=>S.push||(S.push={on:false,meals:['09:00','13:00','19:00'],meal:true,water:true,every:2,from:'10:00',to:'20:00',goal:2000,workout:true,time:'18:00',smart:true});
let reg,key,sent='';
const u8=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const api=async(path,body)=>{const r=await fetch(PUSH_SERVER+path,body&&{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});if(!r.ok)throw Error('server '+r.status);return r.text()};
const water=()=>(S.water=S.water||{})[iso(new Date())]||0;
// на сервер уходят только настройки и отметки за сегодня
const state=()=>{const d=iso(new Date()),p=P();return{tz:Intl.DateTimeFormat().resolvedOptions().timeZone,lang:S.lang||0,
 cfg:{...p,days:S.workoutDays||[]},done:{d,m:[...new Set((S.log[d]||[]).map(x=>x.m??2))],w:water(),t:d in(S.done||{})}}};
async function sync(force){if(!PUSH_SERVER||!P().on||!reg)return;const sub=await reg.pushManager.getSubscription();if(!sub)return;
 const body=JSON.stringify(state());if(!force&&body===sent)return;try{await api('/sync',{sub:sub.toJSON(),...JSON.parse(body)});sent=body}catch(e){}}
setInterval(sync,15000);document.addEventListener('visibilitychange',()=>sync());
if('serviceWorker'in navigator)navigator.serviceWorker.ready.then(r=>{reg=r;sync(true)});
const set=(k,v)=>{P()[k]=v;save();sync()};
window.openPush=async()=>{const p=P();
 const box=(k,l)=>`<label class="ck"><input type="checkbox" ${p[k]?'checked':''} onchange="pset('${k}',this.checked)"> <span>${l}</span></label>`;
 const tm=(v,on)=>`<input type="time" value="${v}" onchange="${on}">`;
 sub(`<h1>Уведомления</h1><div class="card">${p.on?'<button onclick="pushTest()">Проверить</button><button class="alt" onclick="pushOff()">Выключить</button>':'<button onclick="pushOn()">Включить уведомления</button>'}<p id="ps"></p></div>
 <div class="card">${box('meal','Напоминать о еде')}${['Завтрак','Обед','Ужин'].map((n,i)=>`<small>${n}</small>${tm(p.meals[i],`pmeal(${i},this.value)`)}`).join('')}</div>
 <div class="card">${box('water','Напоминать о воде')}<small>Каждые (часов)</small><input type="number" min="1" max="6" value="${p.every}" onchange="pset('every',+this.value||2)"><small>С</small>${tm(p.from,"pset('from',this.value)")}<small>До</small>${tm(p.to,"pset('to',this.value)")}<small>Вода за день, мл</small><input type="number" value="${p.goal}" onchange="pset('goal',+this.value||2000)"></div>
 <div class="card">${box('workout','Напоминать о тренировке')}${tm(p.time,"pset('time',this.value)")}<small>Дни тренировок выбираются в разделе «Тренировки».</small></div>
 <div class="card">${box('smart','Умный режим: не напоминать, если уже записано')}</div>`);
 if(PUSH_SERVER&&!key)try{key=await api('/key')}catch(e){}};
window.pset=set;window.pmeal=(i,v)=>{P().meals[i]=v;set('meals',P().meals)};
const say=t=>{const e=$('ps');if(e)e.textContent=tr(t)};
// subscribe вызывается прямо из нажатия: так требует iPhone
window.pushOn=async()=>{if(!armkWebNotifications.isInstalled())return say('Сначала добавьте armkcall на экран «Домой» и откройте приложение с иконки');
 if(!PUSH_SERVER||!key||!reg)return say('Сервер уведомлений ещё не подключён');
 try{await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:u8(key)});P().on=true;save();await sync(true);openPush()}catch(e){say(e.message)}};
window.pushOff=async()=>{const s=await reg?.pushManager.getSubscription();if(s){try{await api('/off',{endpoint:s.endpoint})}catch(e){}await s.unsubscribe()}P().on=false;save();openPush()};
window.pushTest=async()=>{await sync(true);const s=await reg?.pushManager.getSubscription();if(!s)return say('Сервер уведомлений ещё не подключён');try{await api('/test',{endpoint:s.endpoint});say('Готово')}catch(e){say(e.message)}};
window.enableArmkNotifications=window.testArmkNotification=window.openPush;
window.addWater=n=>{const d=iso(new Date());water();S.water[d]=Math.max(0,water()+n);save();render();sync()};
const R=window.render;window.render=()=>{R();const nav=S.goal&&tab=='d'&&document.querySelector('nav');if(nav)nav.insertAdjacentHTML('beforebegin',`<div class="card"><div class="mhead"><div class="grow"><small>Вода</small><br><b>${water()} / ${P().goal} мл</b></div><button class="add" onclick="addWater(-250)">−</button><button class="add" onclick="addWater(250)">+</button></div></div>`)};
const W=window.setup;window.setup=()=>{W();$('app').insertAdjacentHTML('afterbegin','<button onclick="openPush()">Уведомления</button>')};
render();
}
