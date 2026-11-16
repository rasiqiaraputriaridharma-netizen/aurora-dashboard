// One bounded polling loop; visible pages only, no concurrent task and backoff on failure.
export class RefreshLoop {
  constructor(task, {interval=5000,maxDelay=60000,visible=()=>!document.hidden,
    setTimer=(callback,delay)=>setTimeout(callback,delay),clearTimer=key=>clearTimeout(key)}={}) {
    Object.assign(this,{task,interval,maxDelay,visible,setTimer,clearTimer});
    this.running=false;this.pending=null;this.failures=0;this.timer=null;
  }
  start(){this.running=true;return this.wake();}
  stop(){this.running=false;this.clearTimer(this.timer);this.timer=null;}
  wake(){
    this.clearTimer(this.timer);this.timer=null;
    if(!this.running||!this.visible())return this.pending;
    if(this.pending)return this.pending;
    this.pending=(async()=>{
      let ok=false;try{ok=await this.task()!==false;}catch{ok=false;}
      this.failures=ok?0:Math.min(this.failures+1,8);
      return ok;
    })().finally(()=>{
      this.pending=null;
      if(this.running&&this.visible())this.timer=this.setTimer(()=>this.wake(),Math.min(this.maxDelay,this.interval*2**this.failures));
    });
    return this.pending;
  }
}
// Same logical request shares one promise. Different node/range/cursor remains separate.
export function singleFlight(){
  const pending=new Map();
  return (key,task)=>{
    if(pending.has(key))return pending.get(key);
    const promise=Promise.resolve().then(task).finally(()=>pending.delete(key));
    pending.set(key,promise);return promise;
  };
}
