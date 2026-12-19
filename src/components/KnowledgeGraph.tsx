import React,{useEffect,useMemo,useRef,useState} from "react";

export type KnowledgeNode={id:string;label:string;detail?:string;kind:"note"|"pdf"|"mark"|"crop"|"block"|"passage"|"book"|"media"};
export type KnowledgeEdge={source:string;target:string};
type Point={x:number;y:number};
type Props={nodes:KnowledgeNode[];edges:KnowledgeEdge[];structureEdges?:KnowledgeEdge[];onOpen:(id:string)=>void};

const WIDTH=1100,HEIGHT=700;
const positionKey="pdf-study-lab:knowledge-graph-positions:v1";
const loadPositions=():Record<string,Point>=>{try{return JSON.parse(localStorage.getItem(positionKey)??"{}")}catch{return {}}};
const defaultPosition=(index:number):Point=>{
 const angle=index*2.399963229728653,radius=60+Math.sqrt(index)*43;
 return{x:WIDTH/2+Math.cos(angle)*radius,y:HEIGHT/2+Math.sin(angle)*radius};
};
export function KnowledgeGraph({nodes,edges,structureEdges=[],onOpen}:Props){
 const [positions,setPositions]=useState<Record<string,Point>>(loadPositions);
 const [zoom,setZoom]=useState(1);\n const [showStructure,setShowStructure]=useState(false);
 const [pan,setPan]=useState<Point>({x:0,y:0});
 const drag=useRef<{id?:string;kind:"node"|"pan";clientX:number;clientY:number;origin?:Point;panOrigin?:Point;dragged:boolean}|null>(null);
 const svgRef=useRef<SVGSVGElement|null>(null);
 const visibleNodes=useMemo(()=>{\n  if(showStructure)return nodes;\n  const endpoints=new Set(edges.flatMap(edge=>[edge.source,edge.target]));\n  return nodes.filter(node=>["note","pdf","book"].includes(node.kind)||endpoints.has(node.id));\n },[nodes,edges,showStructure]);\n const visibleEdges=useMemo(()=>showStructure?[...edges,...structureEdges]:edges,[edges,structureEdges,showStructure]);
 const nodePositions=useMemo(()=>Object.fromEntries(visibleNodes.map((node,index)=>[node.id,positions[node.id]??defaultPosition(index)])),[visibleNodes,positions]);
 useEffect(()=>{localStorage.setItem(positionKey,JSON.stringify(positions))},[positions]);
 const edgeKey=(edge:KnowledgeEdge)=>edge.source+"::"+edge.target;
 const beginNode=(event:React.PointerEvent<SVGGElement>,node:KnowledgeNode)=>{
  event.stopPropagation();
  const point=nodePositions[node.id]??defaultPosition(0);
  drag.current={id:node.id,kind:"node",clientX:event.clientX,clientY:event.clientY,origin:point,dragged:false};
  svgRef.current?.setPointerCapture(event.pointerId);
 };
 const move=(event:React.PointerEvent<SVGSVGElement>)=>{
  const active=drag.current;if(!active)return;
  if(Math.abs(event.clientX-active.clientX)+Math.abs(event.clientY-active.clientY)>3)active.dragged=true;
  if(active.kind==="node"&&active.id&&active.origin){
   const rect=event.currentTarget.getBoundingClientRect(),dx=(event.clientX-active.clientX)*WIDTH/rect.width/zoom,dy=(event.clientY-active.clientY)*HEIGHT/rect.height/zoom;
   setPositions(current=>({...current,[active.id!]:{x:Math.max(25,Math.min(WIDTH-25,active.origin!.x+dx)),y:Math.max(25,Math.min(HEIGHT-25,active.origin!.y+dy))}}));
  }else if(active.kind==="pan"&&active.panOrigin){
   setPan({x:active.panOrigin.x+event.clientX-active.clientX,y:active.panOrigin.y+event.clientY-active.clientY});
  }
 };
 const end=(event:React.PointerEvent<SVGSVGElement>)=>{
  const active=drag.current;
  if(active?.kind==="node"&&active.id&&!active.dragged)onOpen(active.id);
  drag.current=null;
  if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
 };
 const startPan=(event:React.PointerEvent<SVGSVGElement>)=>{
  if(event.target!==event.currentTarget)return;
  drag.current={kind:"pan",clientX:event.clientX,clientY:event.clientY,panOrigin:pan,dragged:false};
  event.currentTarget.setPointerCapture(event.pointerId);
 };
 const changeZoom=(delta:number)=>setZoom(value=>Math.max(.45,Math.min(2.3,value+delta)));
 const color=(kind:KnowledgeNode["kind"])=>kind==="note"?"#b98c4e":kind==="pdf"?"#6f91a5":kind==="crop"?"#c28d39":kind==="mark"?"#8b775a":kind==="block"?"#6c9d9a":kind==="passage"?"#7f9b75":kind==="media"?"#b18ec3":"#a58bba";
 const nodeById=new Map(visibleNodes.map(node=>[node.id,node]));
 return <div className="knowledge-graph">
  <div className="graph-controls"><button type="button" className={!showStructure?"active":""} aria-pressed={!showStructure} onClick={()=>setShowStructure(false)}>References only</button><button type="button" className={showStructure?"active":""} aria-pressed={showStructure} onClick={()=>setShowStructure(true)}>Show document structure</button><button type="button" onClick={()=>changeZoom(.15)} title="Zoom in">+</button><span>{Math.round(zoom*100)}%</span><button type="button" onClick={()=>changeZoom(-.15)} title="Zoom out">−</button><button type="button" onClick={()=>{setZoom(1);setPan({x:0,y:0})}} title="Reset view">Reset</button><span>{visibleNodes.length} items · {visibleEdges.length} links</span></div>
  <div className="graph-canvas">
   {visibleNodes.length===0?<div className="empty-view"><p>No source items or annotations to show yet.</p></div>:<svg ref={svgRef} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label="Knowledge graph containing notes, PDFs, annotations and passages" style={{touchAction:"none",cursor:"grab"}} onPointerDown={startPan} onPointerMove={move} onPointerUp={end} onPointerCancel={()=>{drag.current=null}} onWheel={event=>{event.preventDefault();changeZoom(event.deltaY<0?.08:-.08)}}>
    <g transform={`translate(${WIDTH/2+pan.x} ${HEIGHT/2+pan.y}) scale(${zoom}) translate(-${WIDTH/2} -${HEIGHT/2})`}>
     {visibleEdges.filter(edge=>nodeById.has(edge.source)&&nodeById.has(edge.target)).map(edge=>{const a=nodePositions[edge.source]!,b=nodePositions[edge.target]!;return <line key={edgeKey(edge)} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#957d5d" strokeWidth="1.1" opacity=".52"/>})}
     {visibleNodes.map(node=>{
      const p=nodePositions[node.id]!,fill=color(node.kind);
      return <g key={node.id} className="knowledge-graph-node" onPointerDown={event=>beginNode(event,node)} style={{cursor:"grab"}}>
       {node.kind==="pdf"?<rect x={p.x-9} y={p.y-9} width="18" height="18" rx="3" fill={fill}/>:node.kind==="crop"?<rect x={p.x-12} y={p.y-8} width="24" height="16" rx="2" fill="none" stroke={fill} strokeWidth="2"/>:node.kind==="mark"?<polygon points={`${p.x},${p.y-11} ${p.x+11},${p.y} ${p.x},${p.y+11} ${p.x-11},${p.y}`} fill={fill}/>:node.kind==="passage"?<rect x={p.x-8} y={p.y-8} width="16" height="16" rx="7" fill={fill}/>:node.kind==="block"?<rect x={p.x-7} y={p.y-7} width="14" height="14" rx="2" fill={fill}/>:node.kind==="media"?<circle cx={p.x} cy={p.y} r="9" fill="none" stroke={fill} strokeWidth="3"/>:<circle cx={p.x} cy={p.y} r={node.kind==="note"?10:8} fill={fill}/>}
       <text x={p.x+17} y={p.y+4} fill="currentColor" fontSize="13" pointerEvents="none">{node.label.slice(0,36)}</text>
       <title>{node.detail?node.label+" · "+node.detail:node.label}</title>
      </g>;
     })}
    </g>
   </svg>}
  </div>
  <p className="graph-legend"><span>● Notes</span><span>■ PDFs</span><span>● Books</span><span>▰ Linked fragments</span>{showStructure&&<span>Expanded view also shows automatic book → passage, note → paragraph and page → annotation structure.</span>} Drag nodes to arrange them. Click a node to open its source.</p>
 </div>;
}
