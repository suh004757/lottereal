const title = '건축물대장 정보 조회 결과';
const notice = '이 문서는 조회 결과를 정리한 참고 자료이며 정부가 발급한 건축물대장 등본이 아닙니다. 제출용은 정부24에서 발급받으세요.';
const encoder = new TextEncoder();

export function jpegAsA4(jpeg,width,height) {
  const chunks = [], offsets = [0];
  let size = 0;
  const add = input => {const chunk = typeof input === 'string' ? encoder.encode(input) : input;chunks.push(chunk);size += chunk.byteLength;};
  const obj = (id,body) => {offsets[id] = size;add(`${id} 0 obj\n${body}\nendobj\n`);};
  add('%PDF-1.4\n');
  obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
  obj(2,'<< /Type /Pages /Count 1 /Kids [3 0 R] >>');
  obj(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Photo 5 0 R >> >> /Contents 4 0 R >>');
  const paint = 'q\n595.28 0 0 841.89 0 0 cm\n/Photo Do\nQ\n';
  obj(4,`<< /Length ${paint.length} >>\nstream\n${paint}endstream`);
  offsets[5] = size;
  add(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.byteLength} >>\nstream\n`);
  add(jpeg);add('\nendstream\nendobj\n');
  const start = size;
  add('xref\n0 6\n0000000000 65535 f \n');
  for (const offset of offsets.slice(1)) add(`${String(offset).padStart(10,'0')} 00000 n \n`);
  add(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(chunks,{type:'application/pdf'});
}

export function paintBuildingPdf({address,checkedAt,rows}) {
  const canvas = document.createElement('canvas');
  canvas.width = 1240;canvas.height = 1754;
  const ctx = canvas.getContext('2d',{alpha:false});
  ctx.fillStyle = '#fff';ctx.fillRect(0,0,1240,1754);
  ctx.textBaseline = 'top';
  const font = (size,bold = false) => {ctx.font = `${bold ? 700 : 400} ${size}px BuildingPrint, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;};
  const wrap = (value,width) => {
    const lines = [];let line = '';
    for (const char of String(value)) {
      if (line && ctx.measureText(line+char).width > width) {lines.push(line);line = '';}
      line += char;
    }
    if (line) lines.push(line);
    return lines;
  };
  const text = (lines,x,y,height) => lines.forEach((line,i) => ctx.fillText(line,x,y+i*height));
  ctx.fillStyle = '#172922';font(53,true);ctx.fillText(title,72,83);
  font(29,true);const addressLines = wrap(address,1096);text(addressLines,72,157,42);
  let y = 160 + addressLines.length*42;
  font(26);ctx.fillText(`조회 시각: ${checkedAt}`,72,y);ctx.fillText('출처: 국토교통부 건축물대장 정보',72,y+40);
  y += 105;
  font(27,true);const warning = wrap(notice,1032);
  ctx.fillStyle='#eef3ef';ctx.fillRect(72,y,1096,warning.length*40+44);
  ctx.fillStyle='#173a2b';text(warning,104,y+22,40);y+=warning.length*40+75;
  // Reserve the footer even for records with long descriptions and many unit rows.
  const bottom = 1540;
  let size = 26, layout;
  do {
    font(size);
    layout = rows.map(([label,value]) => ({label,lines:wrap(value,770)}));
    if (layout.reduce((sum,row) => sum + Math.max(size+18,row.lines.length*(size+7)+12),0) <= bottom-y) break;
    size--;
  } while (size > 9);
  for (const [i,{label,lines}] of layout.entries()) {
    if (y+size+18>bottom) break;
    const step = size+7, shown = lines.slice(0,Math.max(1,Math.floor((bottom-y-12)/step)));
    if (shown.length<lines.length) shown[shown.length-1] = `${shown.at(-1).slice(0,-2)}…`;
    const height = Math.max(size+18,shown.length*step+12);
    ctx.fillStyle = i % 2 ? '#f5f6f5' : '#fff';ctx.fillRect(72,y,1096,height);
    ctx.fillStyle = '#172922';font(size,true);ctx.fillText(label,90,y+7);
    font(size);text(shown,365,y+7,step);y+=height;
  }
  font(23);ctx.fillStyle = '#46564e';ctx.fillText('위반건축물 여부와 소유자는 정부24에서 확인해 주세요.',72,1573);
  font(25,true);ctx.fillText('롯데공인중개사사무소 0507-1402-5055',72,1632);
  font(24);ctx.fillText('lottes.co.kr/jamsilsari',72,1671);
  return canvas;
}

export async function downloadBuildingPdf(data) {
  // A local Korean font keeps the resulting raster readable even on devices without Korean fonts.
  const faces = await document.fonts.load('26px BuildingPrint','건축물대장 정보');
  if (!faces.length) throw new Error('PDF font unavailable');
  const canvas = paintBuildingPdf(data);
  const picture = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',0.93));
  if (!picture) throw new Error('PDF image unavailable');
  const blob = jpegAsA4(new Uint8Array(await picture.arrayBuffer()),canvas.width,canvas.height);
  const url = URL.createObjectURL(blob), link = document.createElement('a');
  link.href = url;link.download = `${title}.pdf`;
  document.body.append(link);link.click();link.remove();
  setTimeout(() => URL.revokeObjectURL(url),60_000);
}
