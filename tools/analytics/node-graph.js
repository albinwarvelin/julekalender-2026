import {orderLayers} from '/graph-layout.js';

const svgElement=(tag,attributes={},text)=>{
  const element=document.createElementNS('http://www.w3.org/2000/svg',tag);
  for(const [key,value] of Object.entries(attributes))element.setAttribute(key,String(value));
  if(text!==undefined)element.textContent=text;
  return element;
};

function wrapTitle(title) {
  const lines=[];let line='';
  for(let word of title.split(/\s+/)) {
    if(line.length+word.length+1>27&&line){lines.push(line);line='';}
    while(word.length>27){lines.push(word.slice(0,27));word=word.slice(27);}
    line+=(line?' ':'')+word;
  }
  if(line)lines.push(line);
  return lines.length?lines:['Uten tittel'];
}

function placeNodes(data) {
  const ids=data.nodes.map(node=>node.id),known=new Set(ids),outgoing=new Map(ids.map(id=>[id,[]]));
  for(const edge of data.links)if(known.has(edge.from)&&known.has(edge.to))outgoing.get(edge.from).push(edge.to);
  const depths=new Map();
  function visit(start,depth){
    if(!known.has(start)||depths.has(start))return;
    depths.set(start,depth);const queue=[start];
    for(let index=0;index<queue.length;index++)for(const next of outgoing.get(queue[index]))if(!depths.has(next)){
      depths.set(next,depths.get(queue[index])+1);queue.push(next);
    }
  }
  visit(data.start,0);
  for(const id of ids)if(!depths.has(id))visit(id,Math.max(0,...depths.values())+2);
  const layers=orderLayers(ids,depths,data.links);
  const maxSlots=Math.max(1,...[...layers.values()].map(row=>row.length));
  const width=maxSlots*270+80,positions=new Map(),titles=new Map(data.nodes.map(node=>[node.id,wrapTitle(node.title)]));
  let y=50;
  for(const [,row] of [...layers].sort((a,b)=>a[0]-b[0])){
    const real=row.filter(Boolean),height=Math.max(64,...real.map(id=>titles.get(id).length*18+30));
    row.forEach((id,index)=>{if(id)positions.set(id,{x:40+(maxSlots-row.length)*135+index*270,y,width:230,height,lines:titles.get(id)});});
    y+=height+80;
  }
  return {positions,width,height:y+30};
}

export function createNodeGraph(viewport,zoomLabel) {
  let zoom=.75,layout=null,svg=null,drag=null;
  const views=new Map();
  function setZoom(value){
    zoom=Math.max(.08,Math.min(2.5,value));
    if(svg&&layout){svg.setAttribute('width',Math.round(layout.width*zoom));svg.setAttribute('height',Math.round(layout.height*zoom));}
    zoomLabel.textContent=Math.round(zoom*100)+' %';
  }
  viewport.addEventListener('pointerdown',event=>{
    if(event.button!==0)return;
    drag={x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
    viewport.setPointerCapture(event.pointerId);
  });
  viewport.addEventListener('pointermove',event=>{
    if(!drag)return;viewport.scrollLeft=drag.left-(event.clientX-drag.x);viewport.scrollTop=drag.top-(event.clientY-drag.y);
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture'])viewport.addEventListener(type,()=>{drag=null;});
  viewport.addEventListener('wheel',event=>{
    if(!event.ctrlKey&&!event.metaKey)return;
    event.preventDefault();const previous=zoom,rect=viewport.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;
    const anchorX=(viewport.scrollLeft+x)/previous,anchorY=(viewport.scrollTop+y)/previous;
    setZoom(zoom*(event.deltaY<0?1.15:1/1.15));viewport.scrollLeft=anchorX*zoom-x;viewport.scrollTop=anchorY*zoom-y;
  },{passive:false});
  function focusNode(id){
    const position=layout?.positions.get(id);if(!position)return;
    if(zoom<.5)setZoom(.75);
    viewport.scrollLeft=(position.x+position.width/2)*zoom-viewport.clientWidth/2;
    viewport.scrollTop=(position.y+position.height/2)*zoom-viewport.clientHeight/2;
    views.get(id)?.focus({preventScroll:true});
  }
  return {
    clear(){viewport.replaceChildren();views.clear();svg=null;layout=null;},
    zoomBy(factor){setZoom(zoom*factor);},
    reset(){setZoom(1);},
    fit(){if(layout)setZoom(Math.min((viewport.clientWidth-20)/layout.width,(viewport.clientHeight-20)/layout.height));viewport.scrollLeft=0;viewport.scrollTop=0;},
    focusNode,
    render(data,metric='visits'){
      layout=placeNodes(data);views.clear();
      svg=svgElement('svg',{xmlns:'http://www.w3.org/2000/svg',viewBox:'0 0 '+layout.width+' '+layout.height,role:'img','aria-label':'Nodebesøk i den publiserte historien','font-family':'system-ui,sans-serif','font-size':13});
      svg.append(svgElement('rect',{width:layout.width,height:layout.height,fill:'#fff'}));
      const definitions=svgElement('defs');
      for(const [id,color] of [['node-arrow','#5d7c6d'],['node-arrow-zero','#cbd2cd']]){
        const marker=svgElement('marker',{id,viewBox:'0 0 10 10',refX:9,refY:5,markerWidth:6,markerHeight:6,orient:'auto'});
        marker.append(svgElement('path',{d:'M 0 0 L 10 5 L 0 10 z',fill:color}));definitions.append(marker);
      }
      svg.append(definitions);
      const lines=svgElement('g',{fill:'none'});
      for(const edge of data.links){
        const from=layout.positions.get(edge.from),to=layout.positions.get(edge.to);if(!from||!to)continue;
        const visited=edge[metric]>0,sx=from.x+from.width/2,sy=from.y+from.height,tx=to.x+to.width/2,ty=to.y;
        let path;
        if(ty>sy){const bend=Math.max(35,(ty-sy)/2);path='M '+sx+' '+sy+' C '+sx+' '+(sy+bend)+' '+tx+' '+(ty-bend)+' '+tx+' '+ty;}
        else{
          const side=Math.max(from.x+from.width,to.x+to.width)+25+((edge.index||0)%6)*9;
          path='M '+sx+' '+sy+' C '+sx+' '+(sy+30)+' '+side+' '+(sy+30)+' '+side+' '+(sy+15)+' L '+side+' '+(ty-25)+' C '+side+' '+(ty-40)+' '+tx+' '+(ty-40)+' '+tx+' '+ty;
        }
        const line=svgElement('path',{d:path,stroke:visited?'#6b8c7b':'#d5dad6','stroke-width':visited?Math.min(5,1+Math.log2(edge[metric]+1)):.8,'stroke-dasharray':visited?'none':'4 5','marker-end':'url(#'+(visited?'node-arrow':'node-arrow-zero')+')'});
        lines.append(line);
      }
      svg.append(lines);
      for(const node of data.nodes){
        const position=layout.positions.get(node.id),count=node[metric],visited=count>0;
        const group=svgElement('g',{tabindex:0,role:'group','aria-label':node.title+': '+count+(metric==='visits'?' besøk':' runder')});
        group.append(svgElement('title',{},node.title+'\n'+node.visits+' besøk i '+node.rounds+' ulike runder'));
        group.append(svgElement('rect',{x:position.x,y:position.y,width:position.width,height:position.height,rx:7,fill:visited?'#e9f2ec':'#fff0ed',stroke:visited?'#648a73':'#ba6555','stroke-width':1.5}));
        const label=svgElement('text',{x:position.x+position.width/2,'text-anchor':'middle',fill:'#26362c'});
        const firstY=position.y+position.height/2-(position.lines.length-1)*9+4;
        position.lines.forEach((text,index)=>label.append(svgElement('tspan',{x:position.x+position.width/2,y:firstY+index*18},text)));
        group.append(label);
        const badgeWidth=Math.max(30,String(count).length*8+16),badgeX=position.x+position.width-badgeWidth-6;
        group.append(svgElement('rect',{x:badgeX,y:position.y-11,width:badgeWidth,height:22,rx:10,fill:visited?'#426a52':'#ac5545'}),svgElement('text',{x:badgeX+badgeWidth/2,y:position.y+4,'text-anchor':'middle',fill:'#fff','font-size':12,'font-weight':600},count));
        group.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();focusNode(node.id);}});
        svg.append(group);views.set(node.id,group);
      }
      viewport.replaceChildren(svg);setZoom(zoom);
    },
  };
}
