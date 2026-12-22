import {prepareRuns,filterRuns,sortRuns,groupRuns,distribution,formatValue,valueKey,valuesOf,csvText,chartData,validateConfig} from './model.js';
import {drawChart} from './chart.js';
import {nodeCoverage} from './node-data.js';
import {createNodeGraph} from './node-graph.js';

const $=id=>document.getElementById(id);
let token=location.hash.slice(1);
try { token=token||sessionStorage.getItem('odag-analysis-token')||''; if(token) sessionStorage.setItem('odag-analysis-token',token); } catch { /* The fragment still works if browser storage is blocked. */ }
history.replaceState(null,'','/');
const state={runs:[],fields:[],columns:new Set(['name','round_number','score']),filters:[],sort:'score',descending:true,expanded:new Set(),selectedGroup:null,sqlResult:null};
const nodeGraph=createNodeGraph($('node-graph'),$('node-zoom'));
let nodeWorker=null,nodeRevision=0,nodeBundle=null,nodeTraces=[],nodeRejected=[],nodeLoading=false,nodeError=null;
const storageKey='odag-analysis-workspace-v2';
let saved=[];
try {
  const current=localStorage.getItem(storageKey);
  const items=JSON.parse(current||localStorage.getItem('odag-analyses')||'[]');
  if(Array.isArray(items)) saved=items.map(item=>current?checkConfig(item):{...validateConfig(item),kind:'sql'});
} catch { /* Existing storage is preserved until an explicit save. */ }
function message(text,error=false){$('message').textContent=text;$('message').classList.toggle('error',error);}
const guard=action=>async event=>{try{await action(event);}catch(error){message(error.message,true);}};
async function api(path,data={}){
  const response=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Analytics-Token':token},body:JSON.stringify(data)});
  const body=await response.json();if(!response.ok) throw new Error(body.error||'Forespørselen feilet.');return body;
}
function node(tag,text,attributes={}){
  const element=document.createElement(tag);if(text!==undefined) element.textContent=text;
  for(const [key,value] of Object.entries(attributes)) element.setAttribute(key,value);
  return element;
}
function button(text,action){const element=node('button',text);element.addEventListener('click',guard(action));return element;}
function options(id,items,selected){
  $(id).replaceChildren(...items.map(([value,label])=>{const item=node('option',label);item.value=value;return item;}));
  if(items.some(([value])=>value===selected)) $(id).value=selected;
}
const field=id=>state.fields.find(item=>item.id===id);
function display(value,definition){
  if(definition?.type==='date' && value!==null && value!==undefined) return new Date(value*1000).toLocaleString('nb-NO');
  return formatValue(value);
}
function criteria(){return {search:$('search').value,story:$('story').value,from:$('from').value,to:$('to').value,status:$('status').value,filters:state.filters};}
function baseRuns(){return filterRuns(state.runs,state.fields,criteria());}
function inGroup(run){return !state.selectedGroup || valuesOf(run.values[$('group').value]).some(value=>valueKey(value)===state.selectedGroup.key);}
function visibleRuns(){return sortRuns(baseRuns().filter(inGroup),state.sort,state.descending);}
function refreshFieldControls(){
  if(!field(state.sort)) state.sort='score';
  const choices=state.fields.map(item=>[item.id,item.label]);
  options('sort-field',choices,state.sort);options('metric',choices,$('metric').value||'score');
  options('group',[['','Ingen gruppering'],...choices],$('group').value);
  options('filter-field',choices,$('filter-field').value||'score');
  const stories=[...new Set(state.runs.map(run=>run.values.story_hash).filter(Boolean))];
  options('story',[['','Alle historieutgaver'],...stories.map(hash=>[hash,hash.slice(0,14)+'…'])],$('story').value);
  $('story-control').hidden=stories.length<2;
  $('columns').replaceChildren(...state.fields.map(item=>{
    const label=node('label'),checkbox=node('input');checkbox.type='checkbox';checkbox.checked=state.columns.has(item.id);
    checkbox.addEventListener('change',()=>{if(checkbox.checked)state.columns.add(item.id);else state.columns.delete(item.id);renderRuns();});
    label.append(checkbox,document.createTextNode(item.label));return label;
  }));
  filterSuggestions();
}
function filterSuggestions(){
  const id=$('filter-field').value,values=new Map();
  for(const run of state.runs) for(const value of valuesOf(run.values[id])) if(value!==null) values.set(String(value),String(value));
  $('filter-values').replaceChildren(...[...values.values()].sort((a,b)=>a.localeCompare(b,'nb',{numeric:true})).slice(0,500).map(value=>{const item=node('option');item.value=value;return item;}));
}
function renderFilters(){
  $('filters').replaceChildren(...state.filters.map((filter,index)=>button((field(filter.field)?.label||filter.field)+' '+filter.operator+' '+(['missing','present'].includes(filter.operator)?'':formatValue(filter.value))+' ×',()=>{state.filters.splice(index,1);state.selectedGroup=null;render();})));
}
function detail(run){
  const wrapper=node('div',undefined,{class:'run-detail'});
  wrapper.append(node('strong','Spillerens rute'));
  const route=run.raw.route||[],history=run.raw.history||[];
  const trace=nodeTraces.find(item=>item.runId===run.raw.id);
  const path=node('ol',undefined,{class:'run-path','aria-label':'Besøkte noder i rekkefølge'});
  route.forEach((visit,index)=>{
    const step=trace?.steps?.[index],view=step?.nodeId===visit.nodeId?step:null;
    const action=history[index]?.nodeId===visit.nodeId?history[index]:null;
    const item=node('li');
    item.append(node('strong',view?.title||visit.title||visit.nodeId));
    if(action?.choiceId!==undefined)item.append(node('div','Valgte: '+(view?.choiceText??action.choiceId)));
    for(const [variable,value] of Object.entries(action?.values||{})){
      item.append(node('div',(view?.answerLabels?.[variable]||variable)+': '+formatValue(value)));
    }
    path.append(item);
  });
  if(route.length)wrapper.append(path);
  else wrapper.append(node('p','Ingen rute er lagret for denne runden. Ruten lagres når runden fullføres.'));
  if(route.length&&!nodeLoading&&!trace)wrapper.append(node('p','Nodetitler og svar vises fra den lagrede runden. Valg vises med lagret ID fordi valgteksten ikke kunne gjenskapes.',{class:'route-note'}));
  const table=node('table'),body=node('tbody');
  for(const item of state.fields){
    if(item.id.startsWith('answer:')||item.id.startsWith('choice:')||run.values[item.id]===null||run.values[item.id]===undefined)continue;
    const tr=node('tr');tr.append(node('th',item.label),node('td',display(run.values[item.id],item)));body.append(tr);
  }
  table.append(body);
  const values=node('details');values.append(node('summary','Poeng, sluttverdier og øvrige opplysninger'),table);wrapper.append(values);
  const raw=node('details');raw.append(node('summary','Rådata'),node('pre',JSON.stringify(run.raw,null,2)));wrapper.append(raw);
  return wrapper;
}
function renderRuns(){
  const runs=visibleRuns(),columns=state.fields.filter(item=>state.columns.has(item.id));
  $('run-count').textContent=runs.length.toLocaleString('nb-NO')+' av '+state.runs.length.toLocaleString('nb-NO')+' runder';
  $('sort-direction').textContent=state.descending?'Synkende ↓':'Stigende ↑';
  const table=node('table'),head=node('thead'),header=node('tr'),body=node('tbody');
  header.append(node('th','Detaljer'));
  for(const item of columns){
    const th=node('th');th.setAttribute('aria-sort',state.sort===item.id?(state.descending?'descending':'ascending'):'none');
    th.append(button(item.label+(state.sort===item.id?(state.descending?' ↓':' ↑'):''),()=>{
      state.descending=state.sort===item.id?!state.descending:false;state.sort=item.id;$('sort-field').value=item.id;renderRuns();
    }));header.append(th);
  }
  head.append(header);
  for(const run of runs){
    const row=node('tr'),cell=node('td'),toggle=button(state.expanded.has(run.raw.id)?'−':'+',()=>{
      if(state.expanded.has(run.raw.id))state.expanded.delete(run.raw.id);else state.expanded.add(run.raw.id);renderRuns();
    });
    toggle.setAttribute('aria-label','Vis alle opplysninger for '+run.values.name+', runde '+formatValue(run.values.round_number));
    toggle.setAttribute('aria-expanded',String(state.expanded.has(run.raw.id)));cell.append(toggle);row.append(cell);
    for(const item of columns)row.append(node('td',display(run.values[item.id],item)));
    body.append(row);
    if(state.expanded.has(run.raw.id)){
      const expanded=node('tr'),td=node('td');td.colSpan=columns.length+1;td.append(detail(run));expanded.append(td);body.append(expanded);
    }
  }
  table.append(head,body);$('runs').replaceChildren(table);
}
function renderGroupTable(groups,definition,metric){
  const table=node('table'),head=node('thead'),header=node('tr'),body=node('tbody');
  const numeric=metric?.type==='number';
  for(const title of [definition.label,'Runder','Andel',...(numeric?['Tallverdier','Gjennomsnitt','Median']:[])])header.append(node('th',title));
  head.append(header);
  for(const group of groups){
    const tr=node('tr'),td=node('td'),selected=state.selectedGroup?.key===group.key;
    const choose=button((selected?'✓ ':'')+formatValue(group.value),()=>{state.selectedGroup=selected?null:{key:group.key,value:group.value};render();});
    choose.setAttribute('aria-pressed',String(selected));td.append(choose);
    tr.append(td,node('td',String(group.count)),node('td',group.share.toLocaleString('nb-NO',{maximumFractionDigits:1})+' %'));
    if(numeric) for(const value of [group.n,group.average,group.median])tr.append(node('td',value===null?'—':value.toLocaleString('nb-NO',{maximumFractionDigits:3})));
    body.append(tr);
  }
  table.append(head,body);$('groups').replaceChildren(table);
}
function renderDistribution(){
  $('groups').replaceChildren();$('chart').replaceChildren();$('chart-note').textContent='';$('distribution-note').textContent='';
  const metric=field($('metric').value),groupField=field($('group').value),base=baseRuns();
  if(!metric)return;
  const groups=groupField?groupRuns(base,groupField.id,metric.id):[];
  if(state.selectedGroup&&!groups.some(group=>group.key===state.selectedGroup.key))state.selectedGroup=null;
  if(groupField)renderGroupTable(groups,groupField,metric);
  $('clear-group').hidden=!state.selectedGroup;
  const selected=base.filter(inGroup),data=distribution(selected,metric,Number($('bins').value));
  const stats=data.stats;
  const summary=stats?.n?' · '+stats.n+' tallverdier · snitt '+stats.average.toLocaleString('nb-NO',{maximumFractionDigits:3})+' · median '+stats.median.toLocaleString('nb-NO',{maximumFractionDigits:3}):'';
  $('distribution-note').textContent=(state.selectedGroup?formatValue(state.selectedGroup.value)+' · ':'')+selected.length+' runder'+summary+(groupField?' · Klikk en gruppe for å se fordelingen og rundene i den.':'');
  $('chart-note').textContent=data.data.note+(metric.type==='number'||metric.type==='date'?' Flere ulike registrerte svar i samme runde bidrar med hver sin tallverdi.':'');
  drawChart($('chart'),data.data.points,data.type,{title:'Fordeling: '+metric.label,xLabel:metric.label,yLabel:data.type==='histogram'?'Antall tallverdier':'Antall runder',onSelect:point=>{
    const group=groupRuns(selected,metric.id,metric.id).find(item=>item.key===point.key);
    if(group){state.filters.push({field:metric.id,operator:'=',value:group.value,typed:true});state.selectedGroup=null;render();}
  }});
}
function renderNodeCoverage(){
  $('node-unvisited').replaceChildren();
  if(!nodeBundle||nodeLoading||nodeError){
    nodeGraph.clear();
    $('node-summary').textContent=nodeError||(nodeLoading?'Beregner besøk med spillmotoren …':'Nodegrafen trenger den publiserte historien. Trykk Oppdater for å hente den.');
    $('node-unvisited-title').textContent='Ubesøkte noder';return;
  }
  const coverage=nodeCoverage(nodeBundle,baseRuns().filter(inGroup),nodeTraces,nodeRejected);
  const missing=coverage.nodes.filter(item=>item.visits===0);
  let summary=coverage.visited+' av '+coverage.nodes.length+' noder besøkt · '+missing.length+' ubesøkte · '+coverage.included+' fullførte runder fra publisert historieutgave.';
  if(coverage.otherVersions)summary+=' '+coverage.otherVersions+' runder fra andre historieutgaver er utelatt.';
  if(coverage.unfinished)summary+=' '+coverage.unfinished+' ufullførte runder mangler lagret rute.';
  if(coverage.rejected)summary+=' '+coverage.rejected+' runder kunne ikke gjenskapes og er utelatt; dekningen er ufullstendig.';
  $('node-summary').textContent=summary;
  $('node-unvisited-title').textContent='Ubesøkte noder ('+missing.length+')';
  $('node-unvisited').append(...missing.map(item=>button(item.title,()=>nodeGraph.focusNode(item.id))));
  nodeGraph.render(coverage,$('node-metric').value);
}
function loadNodeVisits(bundle,records,error){
  nodeRevision++;nodeWorker?.terminate();nodeWorker=null;
  nodeBundle=bundle;nodeTraces=[];nodeRejected=[];nodeError=error||null;nodeLoading=Boolean(bundle);
  if(!bundle){renderNodeCoverage();return;}
  try{
    const revision=nodeRevision;
    nodeWorker=new Worker('/node-worker.js',{type:'module'});
    nodeWorker.onmessage=event=>{
      if(event.data.revision!==nodeRevision)return;
      nodeLoading=false;nodeError=event.data.error||null;nodeTraces=event.data.traces||[];nodeRejected=event.data.rejected||[];
      nodeWorker?.terminate();nodeWorker=null;renderNodeCoverage();renderRuns();
    };
    nodeWorker.onerror=()=>{if(revision!==nodeRevision)return;nodeLoading=false;nodeError='Kunne ikke beregne nodebesøk. Start analyseverktøyet på nytt for å laste siste utgave.';nodeWorker?.terminate();nodeWorker=null;renderNodeCoverage();renderRuns();};
    nodeWorker.postMessage({revision,bundle,records:records.filter(run=>run.completed_at!==null&&run.story_hash===bundle.hash)});
  }catch{nodeLoading=false;nodeError='Nettleseren kunne ikke starte beregningen av nodebesøk.';}
  renderNodeCoverage();
}
function render(){renderFilters();renderDistribution();renderRuns();renderNodeCoverage();}
async function loadRecords(){
  const response=await api('records'),prepared=prepareRuns(response.records);
  state.runs=prepared.runs;state.fields=prepared.fields;state.expanded.clear();state.sqlResult=null;
  loadNodeVisits(response.published_story,response.records,response.story_error);
  $('sql-result').replaceChildren();$('sql-chart').replaceChildren();$('sql-note').textContent='';
  state.columns=new Set([...state.columns].filter(id=>field(id)));state.filters=state.filters.filter(filter=>field(filter.field));
  refreshFieldControls();render();
  const status=response.status;
  $('refresh').disabled=!status.direct;
  $('source').textContent=(status.loaded_direct?'Hentet fra MySQL: ':'Innlastet datakopi: ')+(status.updated_at?new Date(status.updated_at).toLocaleString('nb-NO'):'ingen data');
  if(status.error)message(status.error+(status.loaded?' Tidligere innlastede data beholdes.':''),true);
  else message(status.loaded?'':'Ingen data er lastet inn ennå.');
}
$('refresh').addEventListener('click',guard(async()=>{
  $('refresh').disabled=true;message('Henter runder …');
  try{await api('refresh');await loadRecords();}
  catch(error){message(error.message+' Tidligere innlastede data beholdes.',true);}
  finally{$('refresh').disabled=false;}
}));
for(const id of ['search','status','story','from','to'])$(id).addEventListener(id==='search'?'input':'change',()=>{state.selectedGroup=null;render();});
$('clear').addEventListener('click',()=>{for(const id of ['search','story','from','to'])$(id).value='';$('status').value='Fullført';state.filters=[];state.selectedGroup=null;render();});
$('filter-field').addEventListener('change',filterSuggestions);
$('filter-op').addEventListener('change',()=>{$('filter-value').disabled=['missing','present'].includes($('filter-op').value);});
$('add-filter').addEventListener('click',()=>{
  if(!field($('filter-field').value))return;
  state.filters.push({field:$('filter-field').value,operator:$('filter-op').value,value:$('filter-value').value});state.selectedGroup=null;render();
});
$('sort-field').addEventListener('change',()=>{state.sort=$('sort-field').value;state.columns.add(state.sort);refreshFieldControls();renderRuns();});
$('sort-direction').addEventListener('click',()=>{state.descending=!state.descending;renderRuns();});
for(const id of ['metric','group','bins'])$(id).addEventListener('change',()=>{state.selectedGroup=null;render();});
$('clear-group').addEventListener('click',()=>{state.selectedGroup=null;render();});
$('node-metric').addEventListener('change',renderNodeCoverage);
$('node-minus').addEventListener('click',()=>nodeGraph.zoomBy(1/1.2));
$('node-plus').addEventListener('click',()=>nodeGraph.zoomBy(1.2));
$('node-fit').addEventListener('click',()=>nodeGraph.fit());
$('node-reset').addEventListener('click',()=>nodeGraph.reset());
function download(name,content,type){
  const url=URL.createObjectURL(new Blob([content],{type})),anchor=node('a');anchor.href=url;anchor.download=name;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('node-svg').addEventListener('click',guard(()=>{
  const svg=$('node-graph').querySelector('svg');if(!svg)throw new Error('Nodegrafen er ikke klar ennå.');
  download('nodebesok.svg',new XMLSerializer().serializeToString(svg),'image/svg+xml');
}));
$('csv').addEventListener('click',guard(()=>{
  const columns=state.fields.filter(item=>state.columns.has(item.id));
  download('runder.csv','\uFEFF'+csvText({columns:columns.map(item=>item.label),rows:visibleRuns().map(run=>columns.map(item=>Array.isArray(run.values[item.id])?formatValue(run.values[item.id]):run.values[item.id]??null))}),'text/csv;charset=utf-8');
}));
$('svg').addEventListener('click',guard(()=>{
  const svg=$('chart').querySelector('svg');if(!svg)throw new Error('Ingen diagramdata å eksportere.');
  download('fordeling.svg',new XMLSerializer().serializeToString(svg),'image/svg+xml');
}));
function checkConfig(config){
  if(config?.kind==='sql')return {...validateConfig(config),kind:'sql'};
  if(!config||typeof config.name!=='string'||!config.name.trim()||config.name.length>250||typeof config.metric!=='string'||typeof config.group!=='string'||!Array.isArray(config.columns)||!config.columns.every(id=>typeof id==='string')||!Array.isArray(config.filters))throw new Error('Ugyldig analyseoppsett.');
  const filters=config.filters.map(filter=>{
    if(!filter||typeof filter.field!=='string'||!['=','!=','contains','>','>=','<','<=','missing','present'].includes(filter.operator)||!['string','number','boolean'].includes(typeof filter.value)&&filter.value!==null)throw new Error('Ugyldig filter i oppsett.');
    return {field:filter.field,operator:filter.operator,value:filter.value,typed:filter.typed===true};
  });
  const selection=config.selectedGroup;
  const selectedGroup=selection&&typeof selection.key==='string'&&(['string','number','boolean'].includes(typeof selection.value)||selection.value===null)?{key:selection.key,value:selection.value}:null;
  return {kind:'workspace',name:config.name,metric:config.metric,group:config.group,bins:Math.min(100,Math.max(2,Number(config.bins)||10)),columns:config.columns,filters,selectedGroup,search:String(config.search||''),story:String(config.story||''),from:/^\d{4}-\d{2}-\d{2}$/.test(config.from)?config.from:'',to:/^\d{4}-\d{2}-\d{2}$/.test(config.to)?config.to:'',status:['','Fullført','Ikke fullført'].includes(config.status)?config.status:'',sort:typeof config.sort==='string'?config.sort:'score',descending:config.descending!==false};
}
function currentConfig(){
  return checkConfig({kind:'workspace',name:$('analysis-name').value.trim()||'Min analyse',metric:$('metric').value,group:$('group').value,bins:Number($('bins').value),columns:[...state.columns],...criteria(),selectedGroup:state.selectedGroup,sort:state.sort,descending:state.descending});
}
function refreshSaved(persist=false){
  if(persist)localStorage.setItem(storageKey,JSON.stringify(saved));
  options('saved',[['','Velg lagret analyse'],...saved.map((config,index)=>[String(index),config.name])],$('saved').value);
}
function saveConfig(config){
  const index=saved.findIndex(item=>item.name===config.name);
  if(index<0)saved.push(config);else saved[index]=config;refreshSaved(true);message('Analyseoppsettet er lagret i nettleseren.');
}
$('save').addEventListener('click',guard(()=>saveConfig(currentConfig())));
$('save-sql').addEventListener('click',guard(()=>saveConfig({...validateConfig({name:$('analysis-name').value.trim()||'Min SQL-analyse',sql:$('sql').value,type:$('sql-type').value,x:$('sql-x').value,y:$('sql-y').value,bins:Number($('bins').value)}),kind:'sql'})));
$('open-saved').addEventListener('click',guard(async()=>{
  if($('saved').value==='')return;const config=saved[Number($('saved').value)];$('analysis-name').value=config.name;
  if(config.kind==='sql'){$('sql').value=config.sql;$('sql-type').value=config.type;$('bins').value=config.bins;await runSQL();options('sql-x',state.sqlResult.columns.map(name=>[name,name]),config.x);options('sql-y',state.sqlResult.columns.map(name=>[name,name]),config.y);renderSQL();return;}
  state.columns=new Set(config.columns.filter(id=>field(id)));state.filters=config.filters.filter(filter=>field(filter.field));state.sort=field(config.sort)?config.sort:'score';state.descending=config.descending;state.selectedGroup=config.selectedGroup;
  for(const id of ['metric','group','bins','search','story','from','to','status'])$(id).value=config[id];
  if(!field($('metric').value))$('metric').value='score';if(!$('group').value)state.selectedGroup=null;refreshFieldControls();render();
}));
$('delete-saved').addEventListener('click',guard(()=>{if($('saved').value!==''){saved.splice(Number($('saved').value),1);refreshSaved(true);}}));
$('export-config').addEventListener('click',guard(()=>download('analyseoppsett.json',JSON.stringify({format:'odag-analysis-v2',analyses:[currentConfig(),...saved.filter(item=>item.name!==$('analysis-name').value)]},null,2),'application/json')));
$('import-config').addEventListener('change',guard(async event=>{
  const file=event.target.files[0];if(!file)return;if(file.size>1000000)throw new Error('Oppsettfilen er for stor.');
  const data=JSON.parse((await file.text()).replace(/^\uFEFF/,''));if(!['odag-analysis-v1','odag-analysis-v2'].includes(data.format)||!Array.isArray(data.analyses))throw new Error('Ugyldig oppsettfil.');
  const imported=data.analyses.map(item=>data.format==='odag-analysis-v1'?{...validateConfig(item),kind:'sql'}:checkConfig(item));
  for(const item of imported){let name=item.name;while(saved.some(config=>config.name===name))name+=' (importert)';saved.push({...item,name});}refreshSaved(true);message('Oppsettene er importert.');
}));
async function runSQL(){
  $('run-sql').disabled=true;state.sqlResult=null;renderSQL();
  try{
    const result=await api('query',{sql:$('sql').value});state.sqlResult=result;
    options('sql-x',result.columns.map(name=>[name,name]),$('sql-x').value||result.columns[0]);
    options('sql-y',result.columns.map(name=>[name,name]),result.columns.includes($('sql-y').value)?$('sql-y').value:result.columns[1]||result.columns[0]);
    $('sql-note').textContent=result.rows.length+' rader · '+result.elapsed_ms+' ms'+(result.truncated?' · AVKORTET til 10 000 rader.':'');renderSQL();
  }finally{$('run-sql').disabled=false;}
}
function renderSQL(){
  $('sql-result').replaceChildren();$('sql-chart').replaceChildren();const result=state.sqlResult;if(!result)return;
  const table=node('table'),header=node('tr'),head=node('thead'),body=node('tbody');
  for(const column of result.columns)header.append(node('th',column));head.append(header);
  for(const row of result.rows.slice(0,500)){const tr=node('tr');for(const value of row)tr.append(node('td',formatValue(value)));body.append(tr);}table.append(head,body);$('sql-result').append(table);
  const type=$('sql-type').value;if(type==='table')return;
  const data=chartData(result,type,$('sql-x').value,$('sql-y').value,Number($('bins').value));
  drawChart($('sql-chart'),data.points,type,{title:'Egen SQL-analyse',xLabel:$('sql-x').value,yLabel:$('sql-y').value});
}
$('run-sql').addEventListener('click',guard(runSQL));
$('sql').addEventListener('keydown',guard(async event=>{if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();await runSQL();}}));
for(const id of ['sql-type','sql-x','sql-y'])$(id).addEventListener('change',renderSQL);
$('sql-csv').addEventListener('click',guard(()=>{if(!state.sqlResult)throw new Error('Kjør SQL først.');download('sql-resultat.csv','\uFEFF'+csvText(state.sqlResult),'text/csv;charset=utf-8');}));
$('snapshot').addEventListener('change',guard(async event=>{
  const file=event.target.files[0];if(!file)return;if(file.size>64*1024*1024)throw new Error('Eksporten er større enn 64 MiB.');
  await api('load',JSON.parse((await file.text()).replace(/^\uFEFF/,'')));await loadRecords();
}));
refreshSaved();
loadRecords().catch(error=>message(error.message,true));
