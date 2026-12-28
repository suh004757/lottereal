import {createBuildingRegisterHandler} from './handler.mjs';

const handler = createBuildingRegisterHandler({
  memberAccess: true,
  base: Deno.env.get('SUPABASE_URL'),
  anonKey: Deno.env.get('SUPABASE_ANON_KEY'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  governmentKey: Deno.env.get('DATA_GO_KR_SERVICE_KEY'),
});

Deno.serve(handler);
