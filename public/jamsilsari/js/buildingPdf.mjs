const title = '건축물대장 정보 조회 결과';
const resultNotice = '국토교통부 건축물대장에 등록된 정보를 조회한 결과입니다.';
const issueNotice = '은행이나 관공서에 낼 서류가 필요하면 정부24에서 건축물대장을 발급받으세요.';
const footerNotice = '이 문서는 롯데공인중개사사무소가 조회 결과를 정리한 것으로, 발급된 등본을 대신하지 않습니다.';
// Keep in step with the list under the result on building.html.
const limits = ['대장에 올리지 않은 증축이나 방 나누기, 용도 변경이 있는 집은 실제와 다를 수 있습니다.',
  '최근에 바뀐 내용은 빠져 있을 수 있습니다. 건물 정보는 최대 30일 전에 받은 내용일 수 있습니다.',
  '번지와 건물 이름이 찾는 집과 맞는지 확인하세요.',
  '계약 전에는 집을 직접 보고, 정부24에서 새로 발급한 건축물대장으로 다시 확인하세요.'];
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

export function paintBuildingPdf({address,buildingCheckedAt,unitCheckedAt,rows}) {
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
  font(29,true);const addressLines = wrap(address,1096);text(addressLines,72,154,42);
  let y = 157 + addressLines.length*42;
  font(24);ctx.fillText('출처: 국토교통부 건축물대장 정보',72,y);
  ctx.fillText(`건물 정보 받은 날: ${buildingCheckedAt}`,72,y+36);
  if (unitCheckedAt) ctx.fillText(`호수 정보 조회 시각: ${unitCheckedAt}`,72,y+72);
  y += unitCheckedAt ? 125 : 89;
  ctx.fillStyle='#172922';font(27,true);const resultLines = wrap(resultNotice,1096);text(resultLines,72,y,39);
  y += resultLines.length*39+14;
  font(25);const issueLines = wrap(issueNotice,1096);text(issueLines,72,y,37);y += issueLines.length*37+32;
  // Reserve the footer even for records with long descriptions and many unit rows.
  const bottom = 1330;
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
  font(19);ctx.fillStyle = '#46564e';const footerLines = wrap(footerNotice,1096);text(footerLines,72,1562,29);
  ctx.fillStyle = '#172922';font(25,true);ctx.fillText('실제와 다를 수 있는 경우',72,1362);
  font(23);limits.forEach((line,i) => ctx.fillText(`${i+1}. ${line}`,72,1402+i*36));
  font(23,true);ctx.fillStyle = '#172922';ctx.fillText('롯데공인중개사사무소 0507-1402-5055',72,1640);
  font(22);ctx.fillText('lottes.co.kr/jamsilsari',72,1677);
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
