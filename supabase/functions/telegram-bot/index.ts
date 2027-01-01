import {createTelegramHandler} from './handler.mjs';

Deno.serve(createTelegramHandler({
  botToken: Deno.env.get('TELEGRAM_BOT_TOKEN'),
  base: Deno.env.get('SUPABASE_URL'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
}));
