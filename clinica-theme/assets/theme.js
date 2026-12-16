(()=>{
const h=document.querySelector('[data-sticky]');
if(h)addEventListener('scroll',()=>h.classList.toggle('is-scrolled',scrollY>8),{passive:true});
const b=document.querySelector('[data-burger]'),d=document.getElementById('drawer');
b&&b.addEventListener('click',()=>{const o=b.getAttribute('aria-expanded')==='true';b.setAttribute('aria-expanded',!o);d.hidden=o;});
document.querySelectorAll('[data-tabs]').forEach(t=>{const tabs=[...t.querySelectorAll('[role=tab]')];
 const sel=x=>{tabs.forEach(y=>{const on=y===x;y.setAttribute('aria-selected',on);y.tabIndex=on?0:-1;document.getElementById(y.getAttribute('aria-controls')).hidden=!on;});x.focus();};
 tabs.forEach((x,i)=>{x.addEventListener('click',()=>sel(x));x.addEventListener('keydown',e=>{if(e.key==='ArrowRight')sel(tabs[(i+1)%tabs.length]);if(e.key==='ArrowLeft')sel(tabs[(i-1+tabs.length)%tabs.length]);});});});
document.querySelectorAll('[data-slider]').forEach(s=>{const sec=s.closest('section'),step=()=>s.firstElementChild?s.firstElementChild.offsetWidth+24:300;
 sec.querySelector('[data-next]')?.addEventListener('click',()=>s.scrollBy({left:step(),behavior:'smooth'}));
 sec.querySelector('[data-prev]')?.addEventListener('click',()=>s.scrollBy({left:-step(),behavior:'smooth'}));});
const io=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add('is-in');io.unobserve(e.target);}}),{threshold:.12});
document.querySelectorAll('.reveal').forEach(el=>io.observe(el));
})();
