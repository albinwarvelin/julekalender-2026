export function storyLinks(story) {
  return story.nodes.flatMap(node=>{
    const targets=node.type==='scene' ? (node.choices||[]).map(choice=>choice.next)
      : node.type==='check' ? [...(node.cases||[]).map(item=>item.next),node.fallback?.next]
      : node.type==='random' ? [node.success?.next,node.failure?.next]
      : ['start','input'].includes(node.type) ? [node.next] : [];
    return targets.filter(Boolean).map((to,index)=>({from:node.id,to,index}));
  });
}

function sameValue(left,right) {
  if(typeof left==='number'&&typeof right==='number')return Math.abs(left-right)<=1e-9*Math.max(1,Math.abs(left),Math.abs(right));
  if(left===right)return true;
  if(!left||!right||typeof left!=='object'||typeof right!=='object')return false;
  const keys=Object.keys(left);
  return keys.length===Object.keys(right).length&&keys.every(key=>Object.hasOwn(right,key)&&sameValue(left[key],right[key]));
}

export function replayVisits(story,run,createGame,onView) {
  const visits=[];
  const game=createGame(story,{seed:run.seed,onVisit:id=>visits.push(id)});
  for(const action of run.history||[]) {
    const current=game.getState();
    if(onView)onView(game.getView(),action);
    if(Object.hasOwn(action,'values'))game.submit({...action,revision:current.history.length});
    else game.choose({...action,revision:current.history.length});
  }
  const final=game.getState();
  const visibleTypes=new Set(['start','input','scene','end']);
  const visibleIds=new Set(story.nodes.filter(node=>visibleTypes.has(node.type)).map(node=>node.id));
  if(final.status!=='ended'||final.nodeId!==run.ending_id||!sameValue(final.score,run.score)||
      !sameValue(final.stats,run.stats)||!sameValue(final.variables,run.variables)||!sameValue(final.flags,run.flags)||
      !sameValue(visits.filter(id=>visibleIds.has(id)),(run.route||[]).map(node=>node.nodeId))) {
    throw new Error('Runden kunne ikke gjenskapes likt den lagrede runden.');
  }
  if(onView)onView(game.getView(),null);
  return visits;
}

export function buildVisitTraces(bundle,records,createGame) {
  const traces=[],rejected=[];
  for(const run of records) {
    if(run.completed_at===null||run.story_hash!==bundle.hash)continue;
    try {
      const steps=[];
      const visits=replayVisits(bundle.story,run,createGame,(view,action)=>steps.push({
        nodeId:view.nodeId,title:view.title,
        choiceText:view.choices.find(choice=>choice.id===action?.choiceId)?.text,
        answerLabels:Object.fromEntries(view.fields.map(field=>[field.variable,field.prompt])),
      }));
      traces.push({runId:run.id,visits,steps});
    }
    catch {rejected.push(run.id);}
  }
  return {traces,rejected};
}

export function nodeCoverage(bundle,runs,traces,rejected=[]) {
  const selected=new Set(runs.map(run=>run.raw.id));
  const nodes=bundle.story.nodes.map(node=>({id:node.id,title:node.title||'Uten tittel',type:node.type,visits:0,rounds:0}));
  const byId=new Map(nodes.map(node=>[node.id,node]));
  const links=storyLinks(bundle.story),byLink=new Map();
  for(const link of links) {
    const key=JSON.stringify([link.from,link.to]);
    if(!byLink.has(key))byLink.set(key,{...link,visits:0,rounds:0});
  }
  let included=0;
  for(const trace of traces) {
    if(!selected.has(trace.runId))continue;
    included++;
    const seenNodes=new Set(),seenEdges=new Set();
    trace.visits.forEach((id,index)=>{
      const node=byId.get(id);
      if(node){node.visits++;seenNodes.add(id);}
      if(index){const key=JSON.stringify([trace.visits[index-1],id]);const edge=byLink.get(key);if(edge){edge.visits++;seenEdges.add(key);}}
    });
    for(const id of seenNodes)byId.get(id).rounds++;
    for(const key of seenEdges)byLink.get(key).rounds++;
  }
  const completed=runs.filter(run=>run.raw.completed_at!==null);
  return {nodes,links:[...byLink.values()],included,rejected:rejected.filter(id=>selected.has(id)).length,
    otherVersions:completed.filter(run=>run.raw.story_hash!==bundle.hash).length,
    unfinished:runs.length-completed.length,visited:nodes.filter(node=>node.visits>0).length,start:bundle.story.start};
}
