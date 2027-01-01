import {createTelegramHandler} from './handler.mjs';

Deno.serve(createTelegramHandler({
  botToken: Deno.env.get('TELEGRAM_BOT_TOKEN') ?? Deno.env.get('telegram_bot_token'),
  base: Deno.env.get('SUPABASE_URL'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
}));
