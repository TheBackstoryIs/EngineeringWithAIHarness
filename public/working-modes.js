const el=id=>document.getElementById(id);
const say=s=>{el('notice').textContent=s};
function node(tag,value,parent){
  const item=document.createElement(tag);
  item.textContent=value;
  parent.append(item);
  return item;
}
function showPanel(id){
  for(const panel of ['workshop','experiment','review','performance'])el(panel).hidden=id!==panel;
  el('workingView').scrollTop=0;
  say('');
}

export function setupWorkingModes(api,setView,active){
  const request=body=>api('/api/working-modes',{method:'POST',headers:{'x-ewai-dashboard':'working-modes'},body:JSON.stringify(body)});
  const mode=el('projectMode');
  let data,session,ideas=[],current,record,report,busy=false;
  const drafts=new Map();
  function accept(next){
    data=next;
    mode.value=data.mode;
    session=data.sessions.find(s=>s.id===session?.id)??data.sessions[0];
    ideas=data.cards.filter(c=>c.session===session?.id);
    current=ideas.find(c=>c.slug===current?.slug);
  }
  function error(e){
    const msg=e.message.includes('stale')?'This workshop changed. Reload before continuing.':e.message;
    say(msg);
    if(el('workingView').hidden)window.alert(msg);
  }
  async function act(job){
    if(busy)return;
    busy=true;
    mode.disabled=true;
    el('workingView').inert=true;
    try{await job()}catch(e){error(e)}
    finally{busy=false;mode.disabled=false;el('workingView').inert=false}
  }
  async function write(action,payload={}){
    const next=await request({action,revision:data.revision,...payload});
    accept(next);
    return next;
  }
  const edit=(action,payload)=>write(action,{slug:current.slug,...payload});
  function board(){
    showPanel('workshop');
    el('workshopName').textContent=session?.name??'Ideas';
    el('sessions').replaceChildren(...data.sessions.map(s=>new Option(s.name,s.id,false,s.id===session?.id)));
    el('sessions').hidden=data.sessions.length<2;
    paint();
  }
  async function settings(){
    try{
      data=await request({action:'settings'});
      mode.value=data.mode;
      mode.disabled=false;
      if(data.mode==='Workshop'&&active()==='board')setView('workshop');
    }catch{mode.title='Working modes require a local project.'}
  }
  settings();
  mode.onchange=()=>act(async()=>{
    const value=mode.value;
    mode.value=data.mode;
    await write('mode',{mode:value});
    setView(value==='Workshop'?'workshop':'board');
  });
  el('new').onclick=()=>{
    const name=window.prompt('Name your workshop');
    if(name?.trim())act(async()=>{await write('session',{name});session=data.sessions.at(-1);accept(data);board()});
  };
  el('sessions').onchange=e=>{
    session=data.sessions.find(s=>s.id===e.target.value);accept(data);board();
  };
  el('capture').onsubmit=e=>{
    e.preventDefault();
    const name=el('idea').value;
    act(async()=>{
      await write('add',{name,session:session?.id});board();el('idea').value='';
      requestAnimationFrame(()=>el('idea').focus());
    });
  };
  const lanes=['Backlog','Considering','Accepted','Rejected']
  let drag
  const ordered=i=>ideas.filter(x=>x.lane===i).sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity))
  function move(x,lane,position){
   const list=ordered(lane).filter(y=>y!==x)
   const pos=position??list.length
   act(async()=>{
    await write('move',{slug:x.slug,lane,position:pos})
    paint()
    say(x.name+' · '+lanes[lane]+' · '+(pos+1)+' of '+(list.length+1))
    const index=ideas.findIndex(c=>c.slug===x.slug)
    requestAnimationFrame(()=>el('ideas').querySelector('[data-index="'+index+'"] .grip')?.focus())
   })
  }
  function clearDrop(){
   document.querySelectorAll('.before,.after,.over').forEach(c=>c.classList.remove('before','after','over'))
  }
  function destination(lane,y){
   const cards=[...lane.querySelectorAll('article')].filter(c=>ideas[c.dataset.index]!==drag)
   const pos=cards.findIndex(c=>{const r=c.getBoundingClientRect();return y<r.top+r.height/2})
   clearDrop()
   if(pos>=0)cards[pos].classList.add('before')
   else if(cards.length)cards.at(-1).classList.add('after')
   else lane.classList.add('over')
   return pos<0?cards.length:pos
  }
  function paint(){
   el('ideas').replaceChildren()
   el('total').textContent=ideas.length+' ideas'
   lanes.forEach((name,i)=>{
    const lane=document.createElement('section'),head=document.createElement('h3')
    lane.className='lane';lane.dataset.lane=i
    const items=ordered(i)
    head.textContent=name
    const count=document.createElement('span');count.textContent=items.length;head.append(count)
    lane.append(head)
    lane.ondragover=e=>{if(drag){e.preventDefault();destination(lane,e.clientY)}}
    lane.ondragleave=e=>{if(!lane.contains(e.relatedTarget))clearDrop()}
    lane.ondrop=e=>{e.preventDefault();lane.classList.remove('over');if(drag)move(drag,i,destination(lane,e.clientY));drag=null}
    if(!items.length){const p=document.createElement('p');p.textContent='Drop an idea here';lane.append(p)}
    for(const x of items){
     const card=document.createElement('article')
     card.draggable=true;card.dataset.index=ideas.indexOf(x)
     card.ondragstart=e=>{drag=x;e.dataTransfer.setData('text/plain',card.dataset.index)}
     card.ondragend=()=>{drag=null;clearDrop()}
     const b=document.createElement('button'),tryIt=document.createElement('button'),info=document.createElement('p')
     b.textContent=x.name;b.className='cardName';b.onclick=()=>openIdea(x,false)
     info.textContent=[x.versions?.length?'v'+(x.pick+1):'',x.kept?x.kept+' kept':'',x.pending?'Decision pending':''].filter(Boolean).join(' · ')||'New idea'
     tryIt.className='tryFast';tryIt.textContent=x.versions?.length?'Continue in Fast':'Try in Fast';tryIt.onclick=()=>openIdea(x,true)
     const grip=document.createElement('button')
     grip.className='grip';grip.title='Drag or tap to move'
     grip.setAttribute('aria-label','Move '+x.name)
     grip.setAttribute('aria-haspopup','dialog')
     const at=items.indexOf(x)
     grip.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown')
     grip.onkeydown=e=>{
      if(!['ArrowUp','ArrowDown'].includes(e.key))return
      e.preventDefault()
      const n=at+(e.key==='ArrowUp'?-1:1)
      if(n>=0&&n<items.length)move(x,i,n)
     }
     grip.onclick=()=>{
      const dialog=el('moveDialog')
      el('moveTitle').textContent='Move '+x.name
      el('targets').replaceChildren()
      for(const [label,n] of [['Move up',at-1],['Move down',at+1]]){
       if(n<0||n>=items.length)continue
       const btn=document.createElement('button')
       btn.textContent=label
       btn.onclick=()=>{dialog.close();move(x,i,n)}
       el('targets').append(btn)
      }
      lanes.forEach((name,n)=>{
       if(n===i)return
       const target=document.createElement('button')
       target.textContent=name
       target.onclick=()=>{dialog.close();move(x,n)}
       el('targets').append(target)
      })
      dialog.showModal()
     }
     card.append(grip,b,info,tryIt);lane.append(card)
    }
    el('ideas').append(lane)
   })
  }
  const fields=['prompt','given','when','then','sampleData','rule','expected','reason','question','owner'];
  function remember(){
    if(current&&!el('experiment').hidden)drafts.set(current.slug,fields.map(id=>el(id).value));
  }
  function openIdea(x,focus){
    act(async()=>{
      record=await request({action:'examples',slug:x.slug});
      current=x;
      fields.forEach((id,i)=>el(id).value=drafts.get(x.slug)?.[i]??'');
      el('notes').value=x.notes;
      el('fastTitle').textContent=x.name;
      el('ideaTitle').textContent='Try an example';
      el('state').value=x.lane;
      el('override').value=x.override??'';
      el('more').open=!focus;
      showPanel('experiment');render();
      if(focus)requestAnimationFrame(()=>el('prompt').focus());
    });
  }
  function render(){
    const x=current,vs=x.versions;
    el('agent').textContent=data.agent?'Run with '+data.agent+' in this project. Each run can edit files and use provider credits.':'To run experiments, launch the dashboard with EWAI_WORKSHOP_AGENT set to codex or claude.';
    el('version').replaceChildren(...vs.map((v,i)=>new Option('v'+(i+1)+' · '+v.instruction.slice(0,60),i,false,i===x.pick)));
    el('version').hidden=!vs.length;
    el('run').disabled=!data.agent||x.override==='Full';
    el('run').textContent=vs.length?'Run next version':'Run in Fast mode';
    el('result').hidden=!vs.length;
    el('initial').hidden=!!vs.length;
    if(vs.length){
      const v=vs[x.pick];
      el('request').textContent=v.instruction;
      el('output').textContent=v.result;
      el('diff').textContent=v.provider+' · '+Math.ceil(v.elapsedMs/1000)+'s · Choosing a response changes context only. Files stay as edited.';
    }
    const pending=record.examples.at(-1)?.decision==='pending';
    el('decision').hidden=!pending;
    el('try').disabled=pending;
    el('history').replaceChildren();
    el('questions').replaceChildren();
    for(const e of record.examples){
      const row=node('div',e.decision+' · '+[e.given,e.when,e.then,e.reason].filter(Boolean).join(' · '),el('history'));
      row.className='wm-list';
      node('button','Replay',row).onclick=()=>example({action:'replay',id:e.id});
    }
    for(const q of record.questions)node('p',q.text+' · '+q.owner,el('questions'));
    el('handoff').disabled=x.lane!==2||pending||(!vs.length&&!record.examples.some(e=>e.decision==='keep'));
    el('why').textContent=x.lane!==2?'Keep experimenting or move to Accepted for Full.':pending?'Decide the open example.':el('handoff').disabled?'Run an iteration or keep an example.':'Continue with this intent and its history.';
  }
  function example(input){
    act(async()=>{
      const {example}=await edit('example',{example:{...input,revision:record.revision}});
      record=await request({action:'examples',slug:current.slug});
      render();
      say(example.result??'Saved');
    });
  }
  el('try').onclick=()=>{
    const input={action:'try',given:el('given').value,when:el('when').value,then:el('then').value};
    if(el('sampleData').value||el('rule').value||el('expected').value){
      try{input.sample=JSON.parse(el('sampleData').value);input.rule=JSON.parse(el('rule').value);input.expected=JSON.parse(el('expected').value)}
      catch{return say('Supply valid JSON for all three sample fields.')}
    }
    example(input);
  };
  for(const action of ['keep','park','reject'])el(action).onclick=()=>example({action,reason:el('reason').value});
  el('add').onclick=()=>example({action:'question',text:el('question').value,owner:el('owner').value});
  el('version').onchange=e=>act(async()=>{await edit('pick',{pick:Number(e.target.value)});render()});
  el('state').onchange=e=>act(async()=>{await edit('move',{lane:Number(e.target.value)});render()});
  el('override').onchange=e=>act(async()=>{await edit('override',{mode:e.target.value||null});render()});
  async function save(){
    if(current.notes!==el('notes').value)await edit('notes',{notes:el('notes').value});
  }
  el('saveNotes').onclick=()=>act(async()=>{await save();say('Notes saved.')});
  el('runForm').onsubmit=e=>{
    e.preventDefault();
    act(async()=>{
      await save();
      say('Running with '+data.agent+'…');
      await edit('run',{instruction:el('prompt').value});
      el('prompt').value='';
      render();say('Agent response saved. Check the changes in your project.');
    });
  };
  el('toBoard').onclick=()=>act(async()=>{remember();await save();board()});
  async function review(cards){
    el('selected').replaceChildren();
    const choices=[];
    for(const x of cards.filter(x=>x.lane===2)){
      const r=await request({action:'examples',slug:x.slug});
      const kept=r.examples.filter(e=>e.decision==='keep');
      const row=node('div','',el('selected'));row.className='wm-list';
      const label=node('label',x.name,row);label.className='wm-row';
      const radio=node('input','',label);radio.type='radio';radio.name='intent';radio.value=x.slug;
      radio.disabled=r.examples.at(-1)?.decision==='pending'||(!x.versions.length&&!kept.length);
      if(!radio.disabled)choices.push({radio,revision:r.revision});
      const v=x.versions[x.pick];
      if(v)node('p','Version '+(x.pick+1)+' · '+v.instruction,row);
      if(x.notes)node('p',x.notes,row);
      for(const item of kept)node('p',[item.given,item.when,item.then].join(' · '),row);
      for(const q of r.questions)node('p',q.text+' · '+q.owner,row);
    }
    if(choices.length)choices[0].radio.checked=true;
    else node('p','No accepted intents with a completed iteration or kept example yet.',el('selected'));
    el('promote').disabled=!choices.length;
    el('promote').onclick=()=>act(async()=>{
      const choice=choices.find(x=>x.radio.checked);
      await write('full',{slug:choice.radio.value,exampleRevision:choice.revision});
      setView('board');
    });
    showPanel('review');
  }
  el('wrap').onclick=()=>act(()=>review(ideas));
  el('handoff').onclick=()=>act(async()=>{remember();await save();await review([current])});
  el('back').onclick=board;
  function money(minor,currency){
    const format=new Intl.NumberFormat('en-GB',{style:'currency',currency});
    return format.format(minor/(10**format.resolvedOptions().maximumFractionDigits));
  }
  function display(list){
    el('rows').replaceChildren();
    for(const r of report[list]){
      const row=node('div','',el('rows'));row.className='wm-list';
      node('strong',r.slug,row);
      const value=(v,unit)=>v==null?unit+' unknown':v+' '+unit;
      node('p',[value(r.totalTokens,'tokens'),value(r.reviewMinutes,'min review'),value(r.reworkMinutes,'min rework'),
        r.elapsedMs==null?'Elapsed time unknown':Math.round(r.elapsedMs/60000)+' min elapsed',
        r.costMinor==null?'Cost unknown':money(r.costMinor,r.currency)].join(' · '),row);
    }
    if(!report[list].length)node('p','No changes in this group.',el('rows'));
  }
  async function performanceView(){
    report=await request({action:'performance'});
    const s=report.summary;
    el('metrics').replaceChildren();
    for(const [label,value] of [['Accepted changes',report.accepted.length],['Total tokens',s.tokens],['Review time (min)',s.minutes],['Cost per change',s.costMinor==null?null:money(s.costMinor,s.currency)]]){
      node('strong',value??'Unknown',node('article',label,el('metrics')));
    }
    const e=report.estimate;
    el('estimate').textContent=e?e.slug+' · Estimated response tokens for the same status request. Full '+e.full+', Fast '+e.fast+'. Estimated difference '+(e.full-e.fast)+' tokens.':'No comparable delivery records yet.';
    const rows=[...report.waiting,...report.accepted];
    form.reset();form.hidden=true;entryId=null;
    el('effortSlug').replaceChildren(...rows.map(r=>{
      const option=new Option(r.slug,r.slug);
      option.dataset.run=r.run;
      return option;
    }));
    el('record').disabled=!rows.length;
    for(const k of ['waiting','accepted']){
      el(k).textContent=k[0].toUpperCase()+k.slice(1)+' ('+report[k].length+')';el(k).onclick=()=>display(k);
    }
    display('accepted');
    showPanel('performance');
    if(report.unavailable.length)say(report.unavailable.length+' records unavailable.');
  }
  const form=el('effort');
  for(const [key,title] of Object.entries({inputTokens:'Input tokens',outputTokens:'Output tokens',reviewMinutes:'Review minutes',reworkMinutes:'Rework minutes',costMinor:'Cost in minor units',currency:'Currency code'})){
    const label=document.createElement('label');label.textContent=title;
    const field=node('input','',label);field.name=key;
    if(key!=='currency'){field.type='number';field.min=0}
    form.querySelector('button').before(label);
  }
  let entryId;
  el('record').onclick=()=>{form.hidden=false;form.scrollIntoView({block:'nearest'})};
  form.onsubmit=e=>{
    e.preventDefault();
    act(async()=>{
      const entry={id:entryId??=crypto.randomUUID()};
      for(const [k,v] of new FormData(form))if(v)entry[k]=k==='currency'?v.toUpperCase():Number(v);
      const target=el('effortSlug').selectedOptions[0];
      await request({action:'effort',slug:target.value,run:target.dataset.run,entry});
      entryId=null;form.reset();form.hidden=true;await performanceView();say('Effort saved.');
    });
  };
  return {show(view){
    remember();
    el('workingView').hidden=!['workshop','performance'].includes(view);
    if(view==='workshop')request({action:'read'}).then(next=>{if(active()===view){accept(next);board()}}).catch(error);
    if(view==='performance')performanceView().catch(error);
  }};
}
