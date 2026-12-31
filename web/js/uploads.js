function viewUploads(slug, libraries) {
  const path = "/uploads/" + encodeURIComponent(slug) + "/files";
  const name = esc(libraries[slug]);
  $app.innerHTML = `<article class="library">
    <div class="lib-switch">${Object.entries(libraries).map(([id,label]) =>
      `<a href="#/uploads/${encodeURIComponent(id)}" aria-current="${id===slug?'page':'false'}">${esc(label)}</a>`).join("")}</div>
    <p class="kicker">Private library</p><h1>${name}</h1>
    <div class="lib-drop"><div><strong>Share files with ${name}</strong>
    <p>Drop images, videos or design files here. Up to 100 MB per file.</p></div>
    <button class="btn primary" type="button">Upload files</button><input hidden type="file" multiple></div>
    <div role="status"></div><h2>Shared files</h2><div class="lib-grid">Loading…</div></article>`;
  const root = $app.querySelector(".library"), grid = root.querySelector(".lib-grid");
  let revision=0, queue=Promise.resolve();
  async function list(){
    const id=++revision;
    try {
      const files=await api(path);
      if(id!==revision) return;
      grid.innerHTML=files.map((f,index)=>{
        const url="/api"+path+"/"+encodeURIComponent(f.file_key);
        const image=/\.(jpg|jpeg|png|webp|avif|gif)$/i.test(f.name);
        return `<article>
          ${image?`<a href="${url}?preview=true" target="_blank" rel="noopener"><img loading="lazy" src="${url}?preview=true" alt="${esc(f.name)}"></a>`:""}
          <div><strong>${esc(f.name)}</strong><small>${(f.size/1048576).toFixed(2)} MB</small>
          <a download href="${url}">Download original ↓</a>
          ${f.can_delete?`<button type="button" class="lib-delete" data-index="${index}">Delete</button>`:""}</div></article>`;
      }).join("") || "No files shared yet.";
      grid.querySelectorAll(".lib-delete").forEach(button=>{
        const file=files[button.dataset.index];
        button.onclick=async()=>{
          if(!confirm(`Permanently delete "${file.name}" from ${libraries[slug]} for everyone? This cannot be undone.`)) return;
          button.disabled=true;
          button.textContent="Deleting�";
          try {
            await api(path+"/"+encodeURIComponent(file.file_key),{method:"DELETE"});
            await list();
          } catch {
            button.disabled=false;
            button.textContent="Delete";
            alert("Could not confirm deletion. Refresh and try again.");
          }
        };
      });
    } catch {grid.textContent="Could not load files. Refresh to try again."}
  }
  function add(files){
    for(const file of files){
      const row=document.createElement("p");
      root.querySelector("[role=status]").append(row);
      const report=text=>row.textContent=file.name+" · "+text;
      report("Queued");
      queue=queue.then(async()=>{
        try{
          if(!file.size || file.size>104857600)throw Error("Choose a file between 1 byte and 100 MB.");
          report("Uploading…");
          const {key,chunk}=await api(path,{method:"POST",body:{name:file.name,size:file.size}});
          for(let i=0;i*chunk<file.size;i++){
            const res=await fetch("/api"+path+"/"+key+"/"+i,{method:"PUT",body:file.slice(i*chunk,(i+1)*chunk)});
            if(!res.ok)throw Error("Upload interrupted. Please retry.");
            report(Math.floor(100*(await res.json()).received/file.size)+"%");
          }
          report("Uploaded");
          await list();
        }catch(e){report(e.message)}
      });
    }
  }
  const drop=root.querySelector(".lib-drop"), input=drop.querySelector("input");
  drop.querySelector("button").onclick=()=>input.click();
  input.onchange=()=>{add(input.files);input.value=""};
  drop.ondragover=e=>{e.preventDefault();drop.classList.add("over")};
  drop.ondragleave=()=>drop.classList.remove("over");
  drop.ondrop=e=>{e.preventDefault();drop.ondragleave();add(e.dataTransfer.files)};
  list();
}
