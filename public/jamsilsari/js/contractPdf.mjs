// Opens a PDF on this device and returns its text pieces. Loaded only after a file is chosen.
import * as pdfjs from '../vendor/pdfjs/pdf.min.mjs';
import cmaps from '../vendor/pdfjs/korean-cmaps.mjs';

pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs',import.meta.url).href;
const MAX_PAGES = 15;

// The page may not make requests, so character maps come from the module above.
class LocalData {
  async fetch({filename}) {
    const text = Object.hasOwn(cmaps,filename) ? cmaps[filename] : null;
    if (!text) throw new Error('not available');
    return Uint8Array.from(atob(text),c => c.charCodeAt(0));
  }
}

export async function textPieces(data) {
  const task = pdfjs.getDocument({data, cMapUrl:'local/', cMapPacked:true, BinaryDataFactory:LocalData, useWorkerFetch:false,
    useWasm:false, isEvalSupported:false, enableXfa:false, stopAtErrors:false, verbosity:0});
  try {
    const doc = await task.promise;
    const pieces = [];
    for (let page=1; page<=Math.min(doc.numPages,MAX_PAGES); page++) {
      const sheet = await doc.getPage(page);
      const {height} = sheet.getViewport({scale:1});
      for (const t of (await sheet.getTextContent()).items) {
        if (t.str?.trim()) pieces.push({page,x:t.transform[4],y:height-t.transform[5]-t.height,w:t.width,h:t.height,text:t.str});
      }
    }
    return pieces;
  } finally {
    await task.destroy();
  }
}
