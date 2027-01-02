-- Sends one published article to the linked admins through our own bot. Only the server may call it.
begin;
alter table public.pf_messenger_log drop constraint pf_messenger_log_action_check;
alter table public.pf_messenger_log add constraint pf_messenger_log_action_check check (action in ('link','unlink','seen','key','article'));

-- Without p_sent_chat: the public words of the article and the chats that have not had it yet.
-- With p_sent_chat: remembers that this chat has it, so asking again never sends it twice.
create or replace function public.messenger_article(p_channel text, p_slug text, p_sent_chat text default null) returns jsonb
language plpgsql security definer set search_path to 'pg_catalog', 'public', 'auth' as $function$
declare a record; chats jsonb;
begin
  select id, slug, title, summary into a from public.market_reports where slug = p_slug and status = 'published';
  if not found then return null; end if;
  if p_sent_chat is not null then
    insert into public.pf_messenger_log(user_id, action, target)
      select user_id, 'article', a.id from public.pf_messenger_links where channel = p_channel and chat_id = p_sent_chat;
    return 'true'::jsonb;
  end if;
  select coalesce(jsonb_agg(m.chat_id), '[]') into chats from public.pf_messenger_links m join auth.users u on u.id = m.user_id
    where m.channel = p_channel and u.raw_app_meta_data->>'role' = 'admin'
      and not exists (select 1 from public.pf_messenger_log g where g.user_id = m.user_id and g.action = 'article' and g.target = a.id);
  return jsonb_build_object('slug', a.slug, 'title', a.title, 'summary', a.summary, 'chats', chats);
end $function$;
revoke all on function public.messenger_article(text, text, text) from public, anon, authenticated;
grant execute on function public.messenger_article(text, text, text) to service_role;
notify pgrst,'reload schema';
commit;
