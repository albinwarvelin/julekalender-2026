import {createGame} from '/game/engine.js';
import {buildVisitTraces} from './node-data.js';

self.onmessage=event=>{
  const {revision,bundle,records}=event.data;
  try {self.postMessage({revision,...buildVisitTraces(bundle,records,createGame)});}
  catch {self.postMessage({revision,error:'Kunne ikke beregne nodebesøk for denne historien.'});}
};
