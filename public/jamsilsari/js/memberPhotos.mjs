import {renderDownsizedJpeg} from '../../js/renderDownsizedJpeg.mjs';
import {validateAdminIntakeImages} from '../../js/adminIntakeImageRules.mjs';

export const MEMBER_PHOTO_LIMIT = 8;
export const MEMBER_PHOTO_BUCKET = 'jamsilsari-member-photos';
const SOURCE_LIMIT = 20 * 1024 * 1024;
const prepared = new WeakSet();

// Only the canvas-encoded JPEG may leave the browser. Never fall back to the original.
export async function prepareMemberPhotos(files) {
  const source = Array.from(files);
  if (source.length > MEMBER_PHOTO_LIMIT || source.some(file => file.size > SOURCE_LIMIT)) {
    throw new Error('사진은 최대 8장, 한 장당 20MB까지 가능합니다.');
  }
  const output = [];
  for (const file of validateAdminIntakeImages(source)) {
    const jpeg = await renderDownsizedJpeg(file,1920,0.82);
    if (jpeg.type !== 'image/jpeg' || !jpeg.size || jpeg.size > 8 * 1024 * 1024) throw new Error('변환된 사진을 사용할 수 없습니다.');
    const photo = new File([jpeg],'member-photo.jpg',{type:'image/jpeg'});
    prepared.add(photo);
    output.push(photo);
  }
  return output;
}

export async function uploadMemberPhotos(photos, officeId, getScopedClient) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(officeId)) throw new Error('Invalid office');
  if (photos.length > MEMBER_PHOTO_LIMIT || photos.some(photo => !prepared.has(photo))) throw new Error('Invalid prepared image');
  const paths = [];
  for (const photo of photos) {
    if (photo.type !== 'image/jpeg' || !photo.size || photo.size > 8 * 1024 * 1024) throw new Error('Invalid prepared image');
    const client = await getScopedClient();
    const path = `member/${officeId}/${crypto.randomUUID()}.jpg`;
    const {error} = await client.storage.from(MEMBER_PHOTO_BUCKET).upload(path,photo,{contentType:'image/jpeg',upsert:false});
    if (error) throw new Error('Photo upload was not confirmed');
    paths.push(path);
  }
  return paths;
}
