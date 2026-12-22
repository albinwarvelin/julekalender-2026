const svgElement=(name,attributes={},content)=>{
  const element=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [key,value] of Object.entries(attributes)) element.setAttribute(key,value);
  if(content!==undefined) element.textContent=content;
  return element;
};

export function drawChart(target,points,type,{title='Fordeling',xLabel='',yLabel='',onSelect}={}) {
  target.replaceChildren();
  if(!points.length || type==='table') return;
  const bars=type==='bar'||type==='histogram',width=960,height=bars ? Math.max(230,points.length*27+65) : 360;
  const left=bars ? 230 : 85,right=85,top=20,bottom=height-55;
  const svg=svgElement('svg',{xmlns:'http://www.w3.org/2000/svg',viewBox:`0 0 ${width} ${height}`,role:'img','aria-label':title,'font-family':'system-ui,sans-serif','font-size':12,fill:'#222'});
  svg.append(svgElement('title',{},title),svgElement('rect',{width,height,fill:'white'}));
  const ys=points.map(p=>p.y),min=Math.min(0,...ys),max=Math.max(0,...ys),range=max-min||1;
  const number=value=>Number(value.toPrecision(5)).toLocaleString('nb-NO');
  if(bars) {
    const scale=value=>left+(value-min)/range*(width-left-right);
    svg.append(svgElement('line',{x1:scale(0),x2:scale(0),y1:top,y2:bottom,stroke:'#aaa'}));
    points.forEach((point,i)=>{
      const y=top+i*27,label=String(point.x),bar=svgElement('rect',{x:Math.min(scale(0),scale(point.y)),y,width:Math.max(1,Math.abs(scale(point.y)-scale(0))),height:19,fill:point.y<0 ? '#a34d43' : '#42695b'});
      const text=svgElement('text',{x:left-12,y:y+14,'text-anchor':'end'},label.length>29 ? label.slice(0,28)+'…' : label);
      text.append(svgElement('title',{},label)); bar.append(svgElement('title',{},`${label}: ${point.y}`));
      if(onSelect && point.key!==undefined) {
        bar.setAttribute('tabindex','0');bar.setAttribute('role','button');bar.setAttribute('aria-label',`Vis runder: ${label}`);
        bar.addEventListener('click',()=>onSelect(point));
        bar.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onSelect(point);}});
      }
      svg.append(text,bar,svgElement('text',{x:Math.max(scale(0),scale(point.y))+6,y:y+14},number(point.y)));
    });
    svg.append(svgElement('text',{x:left,y:height-12},yLabel||'Antall runder'));
  } else {
    const scatter=type==='scatter',xs=points.map(p=>p.x),xmin=scatter ? Math.min(...xs) : 0,xmax=scatter ? Math.max(...xs) : points.length-1;
    const sx=(p,i)=>left+((scatter?p.x:i)-xmin)/(xmax-xmin||1)*(width-left-right),sy=y=>bottom-(y-min)/range*(bottom-top);
    for(let i=0;i<=4;i++) {const value=min+range*i/4,y=sy(value);svg.append(svgElement('line',{x1:left,x2:width-right,y1:y,y2:y,stroke:'#e0e0e0'}),svgElement('text',{x:left-10,y:y+4,'text-anchor':'end'},number(value)));}
    if(!scatter) svg.append(svgElement('polyline',{points:points.map((p,i)=>`${sx(p,i)},${sy(p.y)}`).join(' '),fill:'none',stroke:'#42695b','stroke-width':2}));
    points.forEach((point,i)=>{const dot=svgElement('circle',{cx:sx(point,i),cy:sy(point.y),r:3,fill:'#42695b'});dot.append(svgElement('title',{},`${point.x}: ${point.y}`));svg.append(dot);});
    [0,Math.floor((points.length-1)/2),points.length-1].filter((v,i,a)=>a.indexOf(v)===i).forEach(i=>svg.append(svgElement('text',{x:sx(points[i],i),y:bottom+20,'text-anchor':'middle'},String(points[i].x).slice(0,22))));
    svg.append(svgElement('text',{x:left,y:height-10},`${xLabel} → · Y: ${yLabel}`));
  }
  target.append(svg);
}
