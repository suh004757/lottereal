-- First close new sign-ups and turn the Auth hook off.
drop function public.hook_google_signup_only(jsonb);
