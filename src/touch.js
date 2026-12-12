// Each finger owns its initial control until released, even outside its bounds.
(()=>{
  const stick=$('stick'),knob=$('knob'),looks=new Map(),lift=new Map();
  let owner=null,pinch=null;
  if(matchMedia('(pointer: coarse)').matches)document.body.classList.add('touch');
  function center(){
    owner=null;motion.forward=motion.right=0;knob.style.transform='';
  }
  function drive(e){
    const box=stick.getBoundingClientRect(),radius=box.width/2;
    const x=e.clientX-box.left-radius,y=e.clientY-box.top-radius;
    const distance=Math.hypot(x,y),scale=Math.max(distance,radius*.68);
    motion.right=distance<5?0:x/scale;
    motion.forward=distance<5?0:-y/scale;
    knob.style.transform='translate('+motion.right*radius*.6+'px,'+(-motion.forward*radius*.6)+'px)';
  }
  function vertical(){
    motion.up=Number(lift.has('rise'))-Number(lift.has('sink'));
    for(const id of ['rise','sink'])$(id).classList.toggle('active',lift.has(id));
  }
  motion.reset=()=>{center();lift.clear();vertical();looks.clear();pinch=null};
  function release(e){
    if(e.pointerId===owner)center();
    if(looks.delete(e.pointerId))pinch=null;
    for(const [id,pointer] of lift)if(pointer===e.pointerId){lift.delete(id);vertical()}
  }
  function gap(){
    const [a,b]=looks.values();
    return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
  }
  for(const element of [canvas,stick,$('rise'),$('sink')]){
    element.addEventListener('pointerdown',e=>{
      if(element===canvas&&e.pointerType!=='touch')return;
      document.body.classList.add('touch');
      e.preventDefault();
      if(!$('settings').hidden){options();return}
      element.setPointerCapture(e.pointerId);
      if(element===stick){
        if(owner===null){owner=e.pointerId;drive(e)}
      }else if(element===canvas){
        if(looks.size>=2)return;
        looks.set(e.pointerId,{x:e.clientX,y:e.clientY});
        if(looks.size===2)pinch={distance:gap(),fov};
      }else{
        lift.set(element.id,e.pointerId);vertical();
      }
    });
    for(const event of ['pointerup','pointercancel','lostpointercapture'])element.addEventListener(event,release);
  }
  stick.onpointermove=e=>{if(e.pointerId===owner)drive(e)};
  canvas.onpointermove=e=>{
    const p=looks.get(e.pointerId);
    if(!p)return;
    const dx=e.clientX-p.x,dy=e.clientY-p.y;
    p.x=e.clientX;p.y=e.clientY;
    if(pinch){
      $('fov').value=pinch.fov*pinch.distance/gap();
      $('fov').oninput();
    }else{
      const sensitivity=fov*Math.PI/180/Math.max(170,Math.min(canvas.clientWidth,canvas.clientHeight));
      yaw+=dx*sensitivity;pitch=clamp(pitch-dy*sensitivity,-1.56,1.56);
    }
    lastMove=performance.now();dirty=true;
  };
  $('slower').onclick=()=>adjustSpeed(-1);
  $('faster').onclick=()=>adjustSpeed(1);
  $('touchControls').oncontextmenu=e=>e.preventDefault();
  document.addEventListener('visibilitychange',()=>{if(document.hidden){keys.clear();motion.reset()}});
  window.addEventListener('pagehide',motion.reset);
  window.addEventListener('orientationchange',motion.reset);
})();
