function canvas(w,h) {
  const node=document.createElement('canvas');
  node.width=w;node.height=h;
  const ctx=node.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,w,h);
  return {node,ctx};
}
const jpeg=c=>c.toDataURL('image/jpeg',0.74).split(',')[1];
async function textPages(file){
  const pages=[];let surface,y;
  const next=()=>{
    if(surface)pages.push(jpeg(surface.node));
    if(pages.length>=12)throw Error('Text exceeds the 12-page preview limit.');
    surface=canvas(880,1100);y=52;
    surface.ctx.fillStyle='#172824';surface.ctx.font='18px monospace';
  };
  next();
  const source=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()).replace(/\r\n?/g,'\n');
  for(const line of source.split('\n')){
    let current='';
    const draw=()=>{if(y>1050)next();surface.ctx.fillText(current,36,y);y+=26;current='';};
    for(const ch of line.replace(/\t/g,'    ')){
      if(surface.ctx.measureText(current+ch).width>804)draw();
      current+=ch;
    }
    draw();
  }
  pages.push(jpeg(surface.node));return pages;
}
let pdfModules;
async function loadPdf(){
  if(!pdfModules){
    pdfModules=(async()=>{
      const assets=[['pdf.min','sha256-DSnEhx7/C3LziWgl8mc93337zPgVpwlaXRT1qmj6sOU='],['pdf.worker.min','sha256-f8RCwmjRB9ZWdVJSzzjEIqiOglt/DKqsal9YNk3/QXk=']];
      const urls=await Promise.all(assets.map(async([name,integrity])=>{
        const response=await fetch('/vendor/'+name+'.txt',{integrity});
        if(!response.ok)throw Error('PDF renderer unavailable.');
        return URL.createObjectURL(new Blob([await response.arrayBuffer()],{type:'text/javascript'}));
      }));
      const pdfjs=await import(urls[0]);
      pdfjs.GlobalWorkerOptions.workerSrc=urls[1];
      return pdfjs;
    })().catch(e=>{pdfModules=null;throw e;});
  }
  return pdfModules;
}
async function pdfPages(file){
  const pdfjs=await loadPdf();
  const doc=await pdfjs.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,useSystemFonts:true}).promise;
  try{
    if(doc.numPages>12)throw Error('PDF exceeds the 12-page limit.');
    const pages=[];
    for(let n=1;n<=doc.numPages;n++){
      const page=await doc.getPage(n),unit=page.getViewport({scale:1});
      const vp=page.getViewport({scale:1100/Math.max(unit.width,unit.height)});
      const {node,ctx}=canvas(Math.ceil(vp.width),Math.ceil(vp.height));
      await page.render({canvasContext:ctx,viewport:vp}).promise;pages.push(jpeg(node));page.cleanup();
    }
    return pages;
  } finally {await doc.destroy();}
}
export async function prepare(file){
  if(!file.size||file.size>2097152)throw Error('Choose a non-empty file up to 2 MiB.');
  const ext=file.name.split('.').pop().toLowerCase();
  let pages;
  if(ext==='pdf') pages=await pdfPages(file);
  else if(ext==='txt') pages=await textPages(file);
  else if(['png','jpg','jpeg'].includes(ext)){
    const img=await createImageBitmap(file);
    const scale=Math.min(1,1200/Math.max(img.width,img.height));
    const {node,ctx}=canvas(Math.max(1,Math.round(img.width*scale)),Math.max(1,Math.round(img.height*scale)));
    ctx.drawImage(img,0,0,node.width,node.height);img.close();pages=[jpeg(node)];
  } else throw Error('Supported files are PDF, UTF-8 TXT, JPEG and PNG.');
  if(pages.reduce((sum,p)=>sum+p.length,0)>3000000)throw Error('Preview is too large. Try a smaller document.');
  const original=await new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);
  });
  return {filename:file.name,preview:pages,original};
}
