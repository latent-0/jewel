function viewCalendar() {
  const base = "/api/calendar/";
  const looks = [
    [1,"Burgundy portrait"], [5,"Ear detail"], [9,"Necklace crop"], [16,"Amber light"],
    [2,"Pearl layering"], [17,"Black turtleneck"], [18,"Off-the-shoulder portrait"], [19,"Sunlit profile"],
    [3,"Window light"], [7,"Hands and rings"], [8,"Ring close-up"], [20,"Ivory neckline"],
    [21,"Earring close-up"], [22,"Back necklace"], [23,"Stacked bracelets"]
  ];
  const shots = [...[1,2,3].map(i=>["model-"+i,"Calendar shoot model "+i]), ...looks.map(([id,title])=>["look-"+id,title])];
  const tile = ([file,title],i)=>`<button type="button" data-shot="${i}"><img alt="${title}" src="${base}reference/${file}"><span>${title}</span></button>`;
  $app.innerHTML = `<article class="dsm shoot">
    <small>Dhanalakshmi Swarna Mahal</small><h1>Calendar shoot</h1>
    <div class="drop">
      <div><h3>Share designs &amp; images</h3>
      <p>Drop files here or choose several at once. Only DSM and KYU admins can access them.</p>
      <p>Photos, RAW, PDF, PSD, AI, CDR, SVG, ZIP, MP4 and MOV · Up to 100 MB each</p></div>
      <button class="dk-save" type="button">Choose files</button><input type="file" multiple hidden>
    </div>
    <div role="status" class="queue"></div>
    <div class="shared"></div>
    <section><small>01 / Casting</small><h2>Calendar models</h2>
    <div class="portraits">${shots.slice(0,3).map(tile).join("")}</div></section>
    <section><small>02 / Creative direction</small><h2>Calendar shoot mood board</h2>
    <p>Western styling for this month’s shoot. Pair clean necklines and tailored separates with soft side light and close-ups of the jewellery. <a href="https://www.pinterest.com/gayug18/dsm/" target="_blank" rel="noopener noreferrer">Source board ↗</a></p>
    <div class="moods">${shots.slice(3).map((s,i)=>tile(s,i+3)).join("")}</div></section>
    <dialog aria-label="Photo viewer"><img alt=""><div><button aria-label="Previous">←</button><span></span><button aria-label="Next">→</button><button aria-label="Close">×</button></div></dialog>
  </article>`;
  const root=$app.querySelector(".shoot"), find=q=>root.querySelector(q);
  const modal=find("dialog"), pic=find("dialog img"), drop=find(".drop"), input=find("input");
  let index=0;
  function show(i){
    index=(i+shots.length)%shots.length;
    const [name,title]=shots[index];
    pic.src=base+"reference/"+name;
    pic.alt=find("dialog span").textContent=title;
    if(!modal.open) modal.showModal();
  }
  root.querySelectorAll("[data-shot]").forEach(b=>b.onclick=()=>show(+b.dataset.shot));
  const [prev,next,close]=modal.querySelectorAll("button");
  prev.onclick=()=>show(index-1);
  next.onclick=()=>show(index+1);
  close.onclick=()=>modal.close();
  modal.onkeydown=e=>{if(e.key==="ArrowLeft")prev.click();if(e.key==="ArrowRight")next.click()};
  async function list(){
    const area=find(".shared");
    try{
      const files=await api("/calendar/files");
      area.innerHTML=files.length?`<h3>Shared files (${files.length})</h3>`+files.map(f=>{
        const url=base+"files/"+f.file_key;
        const img=/\.(jpe?g|png|gif|webp|avif)$/i.test(f.name);
        return `<div>${img?`<a href="${url}?preview=true" target="_blank" rel="noopener"><img loading="lazy" src="${url}?preview=true" alt="Preview"></a>`:""}<span>${esc(f.name)}<small>${(f.size/1048576).toFixed(2)} MB</small></span><a href="${url}" download>Download ↓</a></div>`;
      }).join(""):"";
    }catch(e){area.textContent="Could not load shared files. Refresh to try again."}
  }
  let queue=Promise.resolve();
  function enqueue(files){
    for(const f of files){
      const row=document.createElement("div");
      find(".queue").append(row);
      row.textContent=f.name+" · Waiting";
      queue=queue.then(async()=>{
        try{
          if(!f.size||f.size>100*1048576)throw Error("Choose a non-empty file up to 100 MB.");
          row.textContent=f.name+" · Uploading…";
          const {key,chunk}=await api("/calendar/files",{method:"POST",body:{name:f.name,size:f.size}});
          for(let i=0;i*chunk<f.size;i++){
            const res=await fetch(base+"files/"+key+"/"+i,{method:"PUT",body:f.slice(i*chunk,(i+1)*chunk)});
            if(!res.ok)throw Error("Upload interrupted. Please try again.");
            row.textContent=f.name+" · "+Math.floor((await res.json()).received/f.size*100)+"%";
          }
          row.textContent=f.name+" · Uploaded";
          await list();
        }catch(e){row.textContent=f.name+" · "+e.message}
      });
    }
  }
  find(".drop button").onclick=()=>input.click();
  input.onchange=()=>{enqueue(input.files);input.value=""};
  drop.ondragover=e=>{e.preventDefault();drop.classList.add("over")};
  drop.ondragleave=()=>drop.classList.remove("over");
  drop.ondrop=e=>{e.preventDefault();drop.ondragleave();enqueue(e.dataTransfer.files)};
  list();
}
