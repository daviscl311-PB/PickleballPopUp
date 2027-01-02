import {useEffect,useId,useRef,useState} from 'react';
import {Check,LockKeyhole,X} from 'lucide-react';
import type {Item,Label} from './visionArchive';
import './RallyTags.css';

type Props={
  item:Item;
  onClose:()=>void;
  onSave:(labels:Label[])=>Promise<void>;
};
const kinds=['Body Bag','Net Cord','Outburst','Great Rally','Winner','Replay','ATP','Great Get'];
const name=(value:string)=>value.trim().replace(/^./,c=>c.toUpperCase());
const key=(tag:Label)=>tag.kind+'|'+tag.player.trim().toLowerCase();
const title=(tag:Label)=>tag.kind+(tag.player?' · '+name(tag.player):'');
const contains=(labels:Label[],tag:Label)=>labels.some(l=>key(l)===key(tag));

export default function RallyTags({item,onClose,onSave}:Props){
  const modal=useRef<HTMLDialogElement>(null);
  const heading=useId();
  const [player,setPlayer]=useState('');
  const [pending,setPending]=useState(false);
  const [error,setError]=useState('');
  const original=item.point?.personal??item.point?.labels??[];
  const [draft,setDraft]=useState<Label[]>(()=>original.slice());
  const remote=item.labels.filter(label=>!contains(original,label));
  const players=[...item.game.team1,...item.game.team2].filter(Boolean);
  const changed=original.length!==draft.length||original.some(t=>!contains(draft,t));
  useEffect(()=>{
    const node=modal.current!;
    node.showModal();
    return ()=>{node.close()};
  },[]);
  function toggle(label:Label){
    if(pending||contains(remote,label))return;
    setError('');
    setDraft(rows=>contains(rows,label)?rows.filter(l=>key(l)!==key(label)):[...rows,label]);
  }
  async function save(){
    if(!changed||pending)return;
    setError('');setPending(true);
    try{
      await onSave(draft);
      onClose();
    }catch(err){
      setPending(false);
      setError(err instanceof Error&&err.message?err.message:'Could not save your tags. Try again.');
    }
  }
  return <dialog ref={modal} className="bvRallyTags" aria-labelledby={heading} onCancel={e=>{e.preventDefault();if(!pending)onClose()}}>
    <div className="rtHead">
      <div><small>Game {item.game.number} · Rally {item.point?.rally}</small><h2 id={heading}>My tags</h2></div>
      <button aria-label="Close tags" type="button" disabled={pending} onClick={onClose}><X/></button>
    </div>
    <div className="rtBody">
      <fieldset disabled={pending}>
        <legend>Who?</legend>
        <div className="rtPeople">{['',...players].map(p=>
          <button key={p} type="button" aria-pressed={player===p} onClick={()=>setPlayer(p)}>{p?name(p):'All players'}</button>)}</div>
      </fieldset>
      <fieldset disabled={pending}>
        <legend>{player?'Tags for '+name(player):'Tags for the rally'}</legend>
        <div className="rtKinds">{kinds.map(kind=>{
          const label={kind,player};
          const locked=contains(remote,label);
          const active=locked||contains(draft,label);
          return <button key={kind} type="button" aria-pressed={active} disabled={locked} onClick={()=>toggle(label)}>
            {kind}{locked?<LockKeyhole aria-label="Court Remote"/>:active?<Check/>:null}
          </button>;
        })}</div>
      </fieldset>
      {!!draft.length&&<div className="rtList" role="group" aria-label="Selected tags">
        {draft.map(label=><button type="button" key={key(label)} disabled={pending} onClick={()=>toggle(label)} aria-label={'Remove '+title(label)}>{title(label)}<X/></button>)}
      </div>}
      {!!remote.length&&<p className="rtRemote"><LockKeyhole/>Court Remote · {remote.map(title).join(', ')}</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
    <div className="rtActions">
      <button type="button" disabled={pending} onClick={onClose}>Cancel</button>
      <button type="button" className="rtSave" onClick={save} disabled={pending||!changed}>{pending?'Saving…':'Save tags'}</button>
    </div>
  </dialog>;
}
