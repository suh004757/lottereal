// ZIP (store only). Already-compressed listing photos need no second compression.
const crcTable = Uint32Array.from({length: 256}, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});

export function photoZip(files) {
  const local = [], directory = [];
  const header = size => new DataView(new ArrayBuffer(size));
  const u16 = (view, offset, n) => view.setUint16(offset,n,true);
  const u32 = (view, offset, n) => view.setUint32(offset,n,true);
  let offset = 0, directorySize = 0;
  for (const {name, bytes} of files) {
    const encoded = new TextEncoder().encode(name);
    let checksum = 0xffffffff;
    for (const byte of bytes) checksum = (checksum >>> 8) ^ crcTable[(checksum ^ byte) & 255];
    const entry = header(30), central = header(46);
    u32(entry,0,0x04034b50); u16(entry,4,20); u16(entry,12,33);
    u32(central,0,0x02014b50); u16(central,4,20); u16(central,6,20); u16(central,14,33);
    for (const [view,start] of [[entry,14],[central,16]]) {
      u32(view,start,checksum ^ 0xffffffff); u32(view,start+4,bytes.length);
      u32(view,start+8,bytes.length); u16(view,start+12,encoded.length);
    }
    u32(central,42,offset);
    local.push(entry.buffer,encoded,bytes); directory.push(central.buffer,encoded);
    offset += 30 + encoded.length + bytes.length;
    directorySize += 46 + encoded.length;
  }
  const end = header(22);
  u32(end,0,0x06054b50); u16(end,8,files.length); u16(end,10,files.length);
  u32(end,12,directorySize); u32(end,16,offset);
  return new Blob([...local,...directory,end.buffer], {type:'application/zip'});
}

const MIME_EXT = {'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif','image/avif':'avif'};
export async function loadPortalPhotos(urls, fetchPhoto = fetch) {
  const files = [];
  let total = 0;
  for (const [i,url] of urls.entries()) {
    const response = await fetchPhoto(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'});
    const extension = MIME_EXT[response.headers.get('content-type')?.split(';')[0].toLowerCase()];
    if (!response.ok || !extension) throw new Error('Photo unavailable');
    const blob = await response.blob();
    total += blob.size;
    if (!blob.size || total > 200 * 1024 * 1024) throw new Error('Photo download too large');
    files.push({name:`photo-${i+1}.${extension}`,blob});
  }
  return files;
}
