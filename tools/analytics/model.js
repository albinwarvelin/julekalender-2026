export function csvText({columns,rows}) {
  const escape = value => {
    let text = value === null ? '' : String(value);
    // Keep spreadsheet applications from treating private text answers as formulas.
    if (typeof value === 'string' && /^[\s\uFEFF]*[=+\-@]/u.test(text)) text = "'"+text;
    return '"' + text.replaceAll('"','""') + '"';
  };
  return [columns,...rows].map(row => row.map(escape).join(';')).join('\r\n');
}

export function validateConfig(config) {
  if (!config || typeof config.name !== 'string' || !config.name.trim() || config.name.length > 250 || typeof config.sql !== 'string' || config.sql.length > 50000 ||
      !['bar','line','scatter','histogram','table'].includes(config.type) || typeof config.x !== 'string' || typeof config.y !== 'string') throw new Error('Ugyldig analyseoppsett.');
  return {name:config.name,sql:config.sql,type:config.type,x:config.x,y:config.y,bins:Math.min(100,Math.max(2,Math.round(Number(config.bins)||10)))};
}

export function chartData(result, type, x, y, bins = 10) {
  const xi = result.columns.indexOf(x), yi = result.columns.indexOf(y);
  const numeric = value => typeof value === 'number' && Number.isFinite(value);
  let points, skipped;
  if (type === 'histogram') {
    const numbers = result.rows.map(row => row[yi]).filter(numeric);
    skipped = result.rows.length - numbers.length;
    if (!numbers.length) return {points:[],note:'Ingen registrerte tallverdier i dette utvalget.'};
    bins = Math.min(100,Math.max(2,Math.round(Number(bins)||10)));
    const min = numbers.reduce((left,right)=>Math.min(left,right),Infinity), max = numbers.reduce((left,right)=>Math.max(left,right),-Infinity);
    if (max === min) return {points:[{x:String(min),y:numbers.length}],note:`Alle tallverdiene er ${min}. ${skipped} tomme eller ikke-numeriske verdier utelatt.`};
    const step = (max-min)/bins, counts = Array(bins).fill(0);
    for (const number of numbers) counts[Math.min(bins-1,Math.floor((number-min)/step))]++;
    points = counts.map((count,i) => ({x:`${Number((min+i*step).toPrecision(4))}–${Number((min+(i+1)*step).toPrecision(4))}`,y:count}));
  } else {
    points = result.rows.filter(row => numeric(row[yi]) && (type !== 'scatter' || numeric(row[xi]))).map(row => ({x:row[xi] ?? '(tom)',y:row[yi]}));
    skipped = result.rows.length-points.length;
  }
  const limit = type === 'bar' || type === 'histogram' ? 300 : 2000, count = points.length;
  return {points:points.slice(0,limit),note:`${Math.min(count,limit)} ${type === 'histogram' ? 'intervaller' : 'punkter'} vist${count>limit ? ` av ${count}; aggreger eller filtrer for å få med alle` : ''}. ${skipped} tomme eller ikke-numeriske verdier utelatt.${result.truncated ? ' Datagrunnlaget er avkortet til 10 000 rader.' : ''}`};
}

export const isNumber = value => typeof value === 'number' && Number.isFinite(value);
export const valueKey = value => JSON.stringify([value === null || value === undefined ? 'missing' : typeof value, value ?? null]);
export const valuesOf = value => Array.isArray(value) ? value : [value ?? null];
const collator = new Intl.Collator('nb', {numeric:true, sensitivity:'base'});

export function formatValue(value) {
  if (value === null || value === undefined) return '(ikke registrert)';
  if (value === '') return '(tom tekst)';
  if (Array.isArray(value)) return value.map(formatValue).join(' · ');
  if (typeof value === 'boolean') return value ? 'Ja' : 'Nei';
  return String(value);
}

export function prepareRuns(records) {
  const definitions = new Map([
    ['name',{label:'Navn',type:'text'}], ['round_number',{label:'Runde',type:'number'}], ['score',{label:'Poeng',type:'number'}],
    ['status',{label:'Status',type:'text'}], ['started_at',{label:'Startet',type:'date'}], ['completed_at',{label:'Fullført',type:'date'}],
    ['duration_seconds',{label:'Varighet (sek)',type:'number'}], ['ending_id',{label:'Avslutning',type:'text'}],
    ['story_hash',{label:'Historieutgave',type:'text'}], ['seed',{label:'Seed',type:'number'}], ['id',{label:'Runde-ID',type:'text'}],
  ]);
  const discovered = new Map();
  const register = (id,label,value) => {
    if (!discovered.has(id)) discovered.set(id,{label,types:new Set()});
    if (value !== null && value !== undefined) discovered.get(id).types.add(typeof value);
  };
  const runs = records.map(record => {
    const values = Object.assign(Object.create(null),record,{
      name:[record.first_name,record.last_name].filter(Boolean).join(' ') || '(uten navn)',
      status:record.completed_at === null ? 'Ikke fullført' : 'Fullført',
    });
    for (const [source,prefix] of [['stats','Stat'],['variables','Sluttverdi'],['flags','Flagg']]) {
      for (const [name,value] of Object.entries(record[source] || {})) {
        const id=`${source}:${name}`; values[id]=value; register(id,`${prefix}: ${name}`,value);
      }
    }
    const collected = new Map();
    for (const action of record.history || []) {
      for (const [variable,value] of Object.entries(action.values || {})) {
        const id=`answer:${JSON.stringify([action.nodeId,variable])}`;
        register(id,`Svar: ${variable} (${action.nodeId})`,value);
        if(!collected.has(id)) collected.set(id,new Map());
        collected.get(id).set(valueKey(value),value);
      }
      if (action.choiceId !== undefined) {
        const id=`choice:${action.nodeId}`; register(id,`Valg: ${action.nodeId}`,action.choiceId);
        if(!collected.has(id)) collected.set(id,new Map());
        collected.get(id).set(valueKey(action.choiceId),action.choiceId);
      }
    }
    for(const [id,items] of collected) values[id]=items.size===1 ? [...items.values()][0] : [...items.values()];
    return {raw:record,values};
  });
  for (const [id,definition] of [...discovered].sort((a,b)=>collator.compare(a[1].label,b[1].label))) {
    definitions.set(id,{label:definition.label,type:definition.types.size===1 && definition.types.has('number') ? 'number' : definition.types.size===1 && definition.types.has('boolean') ? 'boolean' : 'text'});
  }
  return {runs,fields:[...definitions].map(([id,definition])=>({id,...definition}))};
}

export function filterRuns(runs, fields, {search='',story='',from='',to='',status='',filters=[]}={}) {
  const types=new Map(fields.map(f=>[f.id,f.type]));
  const dateBoundary=value=>new Date(value+'T00:00:00').getTime()/1000;
  const fromTime=from ? dateBoundary(from) : null;
  // Calendar day arithmetic also handles daylight saving changes.
  const endDate=to ? new Date(to+'T00:00:00') : null;
  if(endDate) endDate.setDate(endDate.getDate()+1);
  const toTime=endDate ? endDate.getTime()/1000 : null;
  return runs.filter(run=>{
    const data=run.values;
    if(search && !data.name.toLocaleLowerCase('nb').includes(search.toLocaleLowerCase('nb'))) return false;
    if(story && data.story_hash!==story) return false;
    if(status && data.status!==status) return false;
    if(fromTime!==null && data.started_at<fromTime || toTime!==null && data.started_at>=toTime) return false;
    return filters.every(filter=>{
      const values=valuesOf(data[filter.field]);
      if(filter.operator==='missing') return values.every(v=>v===null);
      if(filter.operator==='present') return values.some(v=>v!==null);
      let target=filter.value;
      if(!filter.typed && ['number','date'].includes(types.get(filter.field))) target=target.trim()==='' ? NaN : Number(target.replace(',','.'));
      if(!filter.typed && types.get(filter.field)==='boolean') target=['ja','true','1'].includes(String(target).toLowerCase()) ? true : ['nei','false','0'].includes(String(target).toLowerCase()) ? false : null;
      if(!filter.typed && types.get(filter.field)==='boolean' && target===null) return false;
      const equal=value=>valueKey(value)===valueKey(target);
      if(filter.operator==='!=') return !values.some(equal);
      return values.some(value=>{
        if(filter.operator==='=') return equal(value);
        if(filter.operator==='contains') return value!==null && String(value).toLocaleLowerCase('nb').includes(String(target).toLocaleLowerCase('nb'));
        if(value===null || !isNumber(value) || !isNumber(target)) return false;
        return filter.operator==='>' ? value>target : filter.operator==='>=' ? value>=target : filter.operator==='<' ? value<target : filter.operator==='<=' ? value<=target : false;
      });
    });
  });
}

export function sortRuns(runs,field,descending=false) {
  return [...runs].sort((a,b)=>{
    const x=a.values[field] ?? null,y=b.values[field] ?? null;
    if(x===null || y===null) return x===y ? collator.compare(a.raw.id,b.raw.id) : x===null ? 1 : -1;
    const compared=isNumber(x)&&isNumber(y) ? x-y : typeof x==='boolean'&&typeof y==='boolean' ? Number(x)-Number(y) : collator.compare(formatValue(x),formatValue(y));
    return (descending ? -compared : compared) || collator.compare(a.raw.id,b.raw.id);
  });
}

export function statistics(values) {
  const numbers=values.filter(isNumber).sort((a,b)=>a-b), n=numbers.length, mid=Math.floor(n/2);
  return {n,average:n ? numbers.reduce((sum,v)=>sum+v,0)/n : null,median:n ? n%2 ? numbers[mid] : (numbers[mid-1]+numbers[mid])/2 : null,min:n ? numbers[0] : null,max:n ? numbers[n-1] : null};
}

export function groupRuns(runs,field,metric) {
  const grouped=new Map();
  for(const run of runs) {
    // Each run contributes at most once to each group, even after repeated choices.
    const unique=new Map(valuesOf(run.values[field]).map(value=>[valueKey(value),value]));
    for(const [key,value] of unique) {
      if(!grouped.has(key)) grouped.set(key,{key,value,runs:[]});
      grouped.get(key).runs.push(run);
    }
  }
  return [...grouped.values()].map(group=>({...group,count:group.runs.length,share:runs.length ? group.runs.length/runs.length*100 : 0,...statistics(group.runs.flatMap(run=>valuesOf(run.values[metric])))})).sort((a,b)=>b.count-a.count || collator.compare(formatValue(a.value),formatValue(b.value)));
}

export function distribution(runs,field,bins=10) {
  const values=runs.flatMap(run=>valuesOf(run.values[field.id]));
  if(field.type==='number' || field.type==='date') {
    return {type:'histogram',data:chartData({columns:['value'],rows:values.map(value=>[value])},'histogram','value','value',bins),stats:statistics(values)};
  }
  const groups=groupRuns(runs,field.id,field.id);
  return {type:'bar',data:{points:groups.slice(0,300).map(group=>({x:formatValue(group.value),y:group.count,key:group.key})),note:`${groups.length} grupper · ${runs.length} runder${groups.length>300 ? ' · Diagrammet viser de første 300 gruppene; alle finnes i tabellen.' : ''}`},stats:null};
}
