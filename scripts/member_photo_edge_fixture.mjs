import http from 'node:http';
import {Readable} from 'node:stream';
import {createMemberPhotoHandler} from '../supabase/functions/member-photo/handler.mjs';

const handler = createMemberPhotoHandler({
  base: process.env.SUPABASE_URL,
  anonKey: process.env.SUPABASE_ANON_KEY,
  serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
});

const server = http.createServer(async (request, response) => {
  try {
    const origin = `http://${request.headers.host}`;
    const webRequest = new Request(new URL(request.url, origin), {method: request.method, headers: request.headers});
    const result = await handler(webRequest);
    response.writeHead(result.status, Object.fromEntries(result.headers.entries()));
    if (result.body) Readable.fromWeb(result.body).pipe(response);
    else response.end();
  } catch {
    response.writeHead(500, {'Cache-Control':'no-store'}).end();
  }
});
server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  process.stdout.write(`${address.port}\n`);
});
for (const signal of ['SIGTERM','SIGINT']) process.on(signal, () => server.close(() => process.exit(0)));
