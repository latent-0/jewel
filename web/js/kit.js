function viewKit() {
  const base = "/api/brand-kit/";
  const logos = ["Gold on white","Gold transparent","Original transparent","Ivory transparent","Gold on teal","Ivory on burgundy","Stacked gold on white","Stacked gold on teal","Motif gold","Motif ivory","Profile","Stacked gold","White transparent","White on gold","White on plum","White on burgundy","Original on ivory"];
  const films = ["Complete","Signature"].flatMap(edition =>
    ["Signature","Boutique","Seal","Overlay"].map(title => ({edition,title,file:edition+"-"+title})));
  $app.innerHTML = `<div class="dsm">
    <div class="dk-intro"><div><img src="${base}l2.png" alt="Dhanalakshmi Swarna Mahal">
      <h1>Brand kit</h1><p>Complete &amp; Signature editions</p>
      <a class="dk-save" href="${base}DSM-Merged-Kit.zip" download>Download both editions ↓</a>
      <small>ZIP · 346 MB · Includes all 8 original films</small><p><a href="#/calendar">Calendar shoot &amp; file uploads →</a></p></div>
      <img src="${base}Stationery.webp" alt="DSM stationery and gift packaging"></div>
    <section><small>01 / Motion</small><h2>Animated signatures</h2>
      <div class="dk-studio"><video controls playsinline muted poster="${base}Complete-Signature.webp" src="${base}Complete-Signature.mp4"></video>
      <div class="dk-list">${films.map(({title,edition,file},i)=>`${i%4===0?`<small>${edition} edition</small>`:""}<button data-film="${i}" aria-pressed="${!i}"><img alt="" src="${base}${file}.webp">${title}<span>▷</span></button>`).join("")}</div></div>
      <p>Seal and Overlay preview on solid backgrounds. Both editions include transparent MOV originals in the ZIP.</p></section>
    <section><small>02 / Identity</small><h2>Brand guidelines</h2>
      <div class="dk-pages"><button aria-label="Previous page">←</button><output></output><button aria-label="Next page">→</button></div>
      <img class="dk-page" loading="lazy" alt="Identity guide"></section>
    <section><small>03 / Artwork</small><h2>Logo library</h2>
      <div class="dk-grid">${logos.map((name,i)=>`<a href="${base}l${i+1}.png" download="DSM ${name}.png"><img loading="lazy" class="${[4,10,13].includes(i+1)?'dk-dark':''}" src="${base}l${i+1}.png" alt="">${name} ↓</a>`).join("")}</div></section>
    <section><small>04 / Instagram</small><h2>The diamond edit</h2>
      <div class="dk-social">
        <a href="${base}DSM-Grid.png" target="_blank" rel="noopener"><img loading="lazy" src="${base}DSM-Grid.png" alt="DSM nine-post Instagram grid featuring rings, necklaces, earrings and a bracelet"></a>
        <div><small>Individual photographs</small>
          <div class="dk-shots">${["01","02","08","09"].map((id,i)=>`<a download href="${base}DSM-${id}.png"><img loading="lazy" src="${base}DSM-${id}.png" alt="${["Blue halo ring","Green necklace and studs","Blue floral ring","Pendant necklace"][i]}">Post ${id} ↓</a>`).join("")}</div>
          <a class="dk-save" download href="${base}DSM-Grid.png">Download grid ↓</a>
        </div>
      </div></section>
    <section><small>05 / Applications</small><h2>From boutique to box</h2>
      <div class="dk-prints">${["Boutique","Packaging","Wrapping","Stationery"].map(x=>`<a href="${base}${x}.webp" target="_blank" rel="noopener"><img loading="lazy" src="${base}${x}.webp" alt="${x} concept"></a>`).join("")}</div></section>
    <a class="dk-save" href="${base}DSM-Merged-Kit.zip" download>Download full kit ↓</a></div>`;
  const player = $app.querySelector("video");
  const buttons = $app.querySelectorAll("[data-film]");
  buttons.forEach((btn,i)=>btn.onclick=()=>{
    buttons.forEach(b=>b.setAttribute("aria-pressed",String(btn===b)));
    player.src = base+films[i].file+".mp4";
    player.poster = base+films[i].file+".webp";
    player.play().catch(()=>{});
  });
  const page = $app.querySelector(".dk-page");
  let n=0;
  function turn(step) {
    n=(n+step+19)%19;
    page.src=base+"p"+(n+1)+".webp";
    $app.querySelector(".dk-pages output").textContent=(n+1)+" / 19";
  }
  turn(0);
  $app.querySelectorAll(".dk-pages button").forEach((b,i)=>b.onclick=()=>turn(i?1:-1));
}
