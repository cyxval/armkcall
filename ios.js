// iPhone: замена нативного Android-моста
if(!window.Android){
const KG='armk_groq',KO='armk_openrouter',get=k=>localStorage.getItem(k)||'';
const later=(f,...a)=>setTimeout(()=>window[f]&&window[f](...a),0);
const post=async(url,key,body,ms)=>{const c=new AbortController(),t=setTimeout(()=>c.abort(),ms);
 try{const r=await fetch(url,{method:'POST',signal:c.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify(body)});return{s:r.status,t:await r.text()}}
 catch(e){return{s:0,t:''}}finally{clearTimeout(t)}};
const good=r=>{try{return r.s==200&&!!JSON.parse(r.t).choices[0].message.content}catch(e){return false}};
const fail=(n,r)=>n+(r.s==429?': лимит или сервер занят, подождите минуту.':r.s==401?': ключ не принят.':r.s?': ошибка HTTP '+r.s:': нет ответа, проверьте интернет.');
window.Android={
 hasGroqKey:()=>!!get(KG),hasOpenRouterKey:()=>!!get(KO),hasAiKey:()=>!!(get(KG)||get(KO)),
 saveAiKey(k){k=k.trim();const slot=k.startsWith('gsk_')?KG:k.startsWith('sk-or-v1-')?KO:'';if(slot)localStorage.setItem(slot,k);later('onAiKeySaved',!!slot,slot?'Ключ сохранён':'Это не похоже на ключ Groq или OpenRouter')},
 async openAiRequest(id,raw){const body=JSON.parse(raw);let r,msg='Нет ключа ИИ. Откройте профиль и сохраните ключ.';
  if(get(KG)){const q={model:'qwen/qwen3.8-27b',messages:body.messages,temperature:.1,max_completion_tokens:1500,response_format:{type:'json_object'},reasoning_effort:'none'},u='https://api.groq.com/openai/v1/chat/completions';
   r=await post(u,get(KG),q,20000);if(r.s==400){delete q.reasoning_effort;q.reasoning_format='hidden';r=await post(u,get(KG),q,20000)}
   if(good(r))return later('onOpenRouterResponse',id,r.t);msg=fail('Groq',r)}
  if(get(KO)){r=await post('https://openrouter.ai/api/v1/chat/completions',get(KO),body,35000);if(good(r))return later('onOpenRouterResponse',id,r.t);msg=fail('OpenRouter',r)}
  later('onOpenRouterResponse',id,JSON.stringify({error:{message:msg}}))},
 theme(d){document.querySelector('meta[name=theme-color]').content=d?'#000000':'#ffffff'},
 setWorkoutReminderDays(){later('onWorkoutReminderStatus','В версии для iPhone уведомления пока не работают.')},
 openExactAlarmSettings(){}
}}
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js');
