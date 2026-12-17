(()=>{
const h=document.querySelector('[data-sticky]');
h&&addEventListener('scroll',()=>h.classList.toggle('is-scrolled',scrollY>8),{passive:true});
const b=document.querySelector('[data-burger]'),d=document.getElementById('drawer');
b&&b.addEventListener('click',()=>{const o=b.getAttribute('aria-expanded')==='true';b.setAttribute('aria-expanded',!o);d.hidden=o;});
// Carruseles con flechas y puntos
document.querySelectorAll('[data-slider]').forEach(s=>{
 const sec=s.closest('section'),dots=sec.querySelector('[data-dots]'),items=[...s.children];
 const per=()=>Math.max(1,Math.round(s.clientWidth/(items[0]?.offsetWidth||1)));
 const pages=()=>Math.max(1,items.length-per()+1);
 const go=i=>{const t=items[Math.max(0,Math.min(i,items.length-1))];t&&s.scrollTo({left:t.offsetLeft-s.offsetLeft-(s.clientWidth-t.offsetWidth)/2*(per()===1?1:0),behavior:'smooth'});};
 const cur=()=>{let best=0,bd=1e9;items.forEach((el,i)=>{const dd=Math.abs(el.offsetLeft-s.offsetLeft-s.scrollLeft);if(dd<bd){bd=dd;best=i;}});return best;};
 const draw=()=>{if(!dots)return;dots.innerHTML='';for(let i=0;i<pages();i++){const x=document.createElement('button');x.setAttribute('aria-label','Ir a '+(i+1));x.setAttribute('aria-current',i===Math.min(cur(),pages()-1));x.onclick=()=>go(i);dots.appendChild(x);}};
 sec.querySelector('[data-next]')?.addEventListener('click',()=>go(cur()+1));
 sec.querySelector('[data-prev]')?.addEventListener('click',()=>go(cur()-1));
 let t;s.addEventListener('scroll',()=>{clearTimeout(t);t=setTimeout(draw,80);},{passive:true});addEventListener('resize',draw);draw();
});
// Videos: reproducir/pausar
document.querySelectorAll('[data-media]').forEach(m=>{const btn=m.querySelector('[data-play]'),v=m.querySelector('video');if(!btn)return;
 if(!v){btn.hidden=false;btn.addEventListener('click',()=>location.hash='agendar');return;}
 btn.addEventListener('click',()=>{v.play();v.controls=true;m.classList.add('is-playing');});v.addEventListener('pause',()=>m.classList.remove('is-playing'));});
// Hotspots antes/después
document.querySelectorAll('[data-hotspots]').forEach(w=>{const box=w.parentElement.querySelector('[data-tipbox]'),hs=[...w.querySelectorAll('.hotspot')];
 hs.forEach(x=>x.addEventListener('click',()=>{const on=x.getAttribute('aria-expanded')!=='true';hs.forEach(y=>y.setAttribute('aria-expanded','false'));x.setAttribute('aria-expanded',on);box.hidden=!on;box.textContent=x.dataset.tip;}));});
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('is-in');io.unobserve(e.target);}}),{threshold:.12});
document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
})();
