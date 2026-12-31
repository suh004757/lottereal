import {createTelegramHandler} from './handler.mjs';

Deno.serve(createTelegramHandler({
  botToken: Deno.env.get('TELEGRAM_BOT_TOKEN'),
  webhookSecret: Deno.env.get('TELEGRAM_WEBHOOK_SECRET'),
  base: Deno.env.get('SUPABASE_URL'),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
}));
